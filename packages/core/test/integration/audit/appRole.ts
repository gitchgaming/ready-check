import pg from "pg";
import { databaseUrl } from "../../../../../test/testDatabase.js";

// The app's database user, as C3 sets it up: it reads and writes every table,
// but may only add and read audit rows. Until the test setup creates it and
// runs the tests as it (C3 task 5), `ensureAppRole` creates it here and
// applies stand-in grants, and only when the database doesn't grant it
// anything yet, so the real grant step takes over as soon as it exists.

export const APP_ROLE = "ready_check_app";
const STANDIN_PASSWORD = "ready_check_app";

export const AUDIT_TABLES = ["AuditLog", "AuditText"] as const;

/** Postgres error codes these tests expect. */
export const INSUFFICIENT_PRIVILEGE = "42501";

const dbName = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));
const userOf = (url: string) => decodeURIComponent(new URL(url).username);

/** This test file's own database. */
export const fileDatabase = () => dbName(process.env.DATABASE_URL!);

/** The owner's address for a database: the test server's own user. */
export const ownerUrl = (database = fileDatabase()) => databaseUrl(database);

/** The app user's address for a database. */
export function appUrl(database = fileDatabase()): string {
  const current = process.env.DATABASE_URL!;
  if (userOf(current) === APP_ROLE) {
    const url = new URL(current);
    url.pathname = `/${encodeURIComponent(database)}`;
    return url.toString();
  }
  const url = new URL(ownerUrl(database));
  url.username = APP_ROLE;
  url.password = STANDIN_PASSWORD;
  return url.toString();
}

/** Runs one statement on a database, as whoever the URL names. Errors keep Postgres's code. */
export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(url: string, text: string, values?: unknown[]) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}

export const asApp = <T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[], database?: string) =>
  sql<T>(appUrl(database), text, values);
export const asOwner = <T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[], database?: string) =>
  sql<T>(ownerUrl(database), text, values);

/** The Postgres error code a statement fails with, or undefined if it succeeds. */
export async function failsWith(run: Promise<unknown>): Promise<string | undefined> {
  return run.then(
    () => undefined,
    (e: { code?: string }) => e.code ?? String(e),
  );
}

/** The grants C3's boot step applies, as a stand-in until it exists. */
export async function applyStandInGrants(database = fileDatabase()): Promise<void> {
  const db = pg.escapeIdentifier(database);
  for (const statement of [
    `GRANT CONNECT, TEMPORARY ON DATABASE ${db} TO ${APP_ROLE}`,
    `GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`,
    `REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON "AuditLog", "AuditText" FROM ${APP_ROLE}`,
    `REVOKE ALL ON "_prisma_migrations" FROM ${APP_ROLE}`,
  ]) {
    await asOwner(statement, undefined, database);
  }
}

/** Makes sure the app user exists and has its grants on this database. */
export async function ensureAppRole(database = fileDatabase()): Promise<void> {
  if (userOf(process.env.DATABASE_URL!) === APP_ROLE) return; // the harness runs as it already
  const exists = await asOwner(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [APP_ROLE]);
  if (exists.length === 0) {
    // Roles belong to the whole server, and test files run in parallel.
    const code = await failsWith(
      asOwner(`CREATE ROLE ${APP_ROLE} LOGIN PASSWORD '${STANDIN_PASSWORD}'`, undefined, database),
    );
    if (code && code !== "42710" && code !== "23505") throw new Error(`Couldn't create ${APP_ROLE}: ${code}`);
  }
  const [{ granted }] = await asOwner<{ granted: boolean }>(
    `SELECT has_table_privilege($1, '"Person"', 'INSERT') AS granted`,
    [APP_ROLE],
    database,
  );
  if (!granted) await applyStandInGrants(database);
}
