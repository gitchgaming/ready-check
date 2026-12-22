import { execFileSync } from "node:child_process";
import pg from "pg";
import { FILE_DB_PREFIX, TEMPLATE_DB, TEST_DATABASE_URL, dropDatabase, withServer } from "./testDatabase.js";

/**
 * Once per run: rebuilds the template database from the committed migrations,
 * and drops any per-file copies a crashed run left behind. (Prisma refuses
 * `migrate reset` from an AI agent, so this recreates the database itself.)
 */
export default async function setup() {
  await withServer(async (server) => {
    const leftovers = await server.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE starts_with(datname, $1)",
      [FILE_DB_PREFIX],
    );
    for (const { datname } of leftovers.rows) await dropDatabase(server, datname);
    await dropDatabase(server, TEMPLATE_DB);
    await server.query(`CREATE DATABASE ${pg.escapeIdentifier(TEMPLATE_DB)}`);
  });

  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: "pipe",
  });
}
