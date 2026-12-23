import { execFileSync } from "node:child_process";
import pg from "pg";
import { grantAppRole } from "../packages/core/src/appRole.js";
import { startLocalPostgres } from "./localPostgres.js";
import {
  FILE_DB_PREFIX,
  APP_PASSWORD,
  TEMPLATE_DB,
  TEST_DATABASE_URL,
  USES_LOCAL_POSTGRES,
  dropDatabase,
  withServer,
} from "./testDatabase.js";

/**
 * Once per run: starts the local Postgres if the tests use their own, rebuilds
 * the template database from the committed migrations, and drops any per-file
 * copies a crashed run left behind. (Prisma refuses `migrate reset` from an AI
 * agent, so this recreates the database itself.) Returns the teardown.
 */
export default async function setup() {
  const stopPostgres = USES_LOCAL_POSTGRES ? await startLocalPostgres() : async () => {};

  await withServer(async (server) => {
    const leftovers = await server.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE starts_with(datname, $1)",
      [FILE_DB_PREFIX],
    );
    for (const { datname } of leftovers.rows) await dropDatabase(server, datname);
    await dropDatabase(server, TEMPLATE_DB);
    // UTF8 like Railway's: embedded-postgres's server defaults to SQL_ASCII,
    // where lower() and the pg_c_utf8 collation that character names use
    // don't work.
    await server.query(`CREATE DATABASE ${pg.escapeIdentifier(TEMPLATE_DB)} ENCODING 'UTF8' LOCALE 'C' TEMPLATE template0`);
  });

  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: "pipe",
  });
  // As the boot does: the app user gets the template's grants, which each
  // file's copy keeps.
  const owner = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await owner.connect();
  try {
    await grantAppRole(owner, APP_PASSWORD);
  } finally {
    await owner.end();
  }
  return stopPostgres;
}
