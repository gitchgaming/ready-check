import pg from "pg";

// The two database users (C3). The owner (Railway's own user) runs
// migrations, backups' restores and grantAppRole; the bot, and later the site
// and agent, connect as the app user, which can't change, delete or truncate
// audit rows. grantAppRole runs as the owner at every boot, after migrations,
// so new tables, restores and staging's branch copies are always covered.

export const APP_ROLE = "ready_check_app";

/** Tables the app user may only add to and read. */
export const APPEND_ONLY_TABLES = ["AuditLog", "AuditText"] as const;

const id = pg.escapeIdentifier;

/**
 * Creates the app user if it's missing (and sets its password when one is
 * given), then grants it the current database: read and write on every table,
 * read only on Prisma's migration history, add and read only on the audit
 * tables. Running it twice changes nothing.
 */
export async function grantAppRole(owner: pg.Client, password?: string): Promise<void> {
  const exists = await owner.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [APP_ROLE]);
  if (exists.rowCount === 0) {
    await owner.query(`CREATE ROLE ${id(APP_ROLE)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
  }
  if (password !== undefined) {
    // A password can't be a bound parameter in ALTER ROLE.
    await owner.query(`ALTER ROLE ${id(APP_ROLE)} PASSWORD ${pg.escapeLiteral(password)}`);
  }

  const { rows } = await owner.query<{ db: string }>("SELECT current_database() AS db");
  const app = id(APP_ROLE);
  await owner.query(`GRANT CONNECT ON DATABASE ${id(rows[0]!.db)} TO ${app}`);
  await owner.query(`GRANT USAGE ON SCHEMA public TO ${app}`);
  await owner.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${app}`);
  await owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${app}`);
  await owner.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${app}`);
  // Backups run as the app user and dump the migration history, so it may read it.
  await owner.query(`REVOKE INSERT, UPDATE, DELETE ON "_prisma_migrations" FROM ${app}`);
  for (const table of APPEND_ONLY_TABLES) {
    await owner.query(`REVOKE UPDATE, DELETE ON ${id(table)} FROM ${app}`);
  }
}
