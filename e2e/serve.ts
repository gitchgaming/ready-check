// The browser tests' server (Playwright's webServer): the tests' own Postgres
// (embedded unless TEST_DATABASE_URL is set, as for Vitest), a fresh
// database migrated from the committed migrations, the app user's grants,
// then the testing site (apps/web/src/testing/main.ts) as that user, as
// production runs. Run with `tsx --conditions=source`.
import { execFileSync } from "node:child_process";
import pg from "pg";
import { grantAppRole } from "../packages/core/src/appRole.js";
import { startLocalPostgres } from "../test/localPostgres.js";
import { APP_PASSWORD, USES_LOCAL_POSTGRES, asAppUser, databaseUrl, dropDatabase, withServer } from "../test/testDatabase.js";

export const E2E_DB = "ready_check_e2e";
if (process.env.NODE_ENV !== "test") throw new Error("e2e/serve.ts runs only under NODE_ENV=test (Playwright sets it).");

const stopPostgres = USES_LOCAL_POSTGRES ? await startLocalPostgres() : async () => {};
const ownerUrl = databaseUrl(E2E_DB);
await withServer(async (server) => {
  await dropDatabase(server, E2E_DB);
  await server.query(`CREATE DATABASE ${pg.escapeIdentifier(E2E_DB)} ENCODING 'UTF8' LOCALE 'C' TEMPLATE template0`);
});
execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: ownerUrl }, stdio: "pipe" });
const owner = new pg.Client({ connectionString: ownerUrl });
await owner.connect();
try {
  await grantAppRole(owner, APP_PASSWORD);
} finally {
  await owner.end();
}

process.env.DATABASE_URL = asAppUser(ownerUrl);
// main.ts checks this again (a local test database, NODE_ENV=test) before it empties anything.
const stop = () => {
  void stopPostgres().finally(() => process.exit(0));
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
await import("../apps/web/src/testing/main.js");
