import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll } from "vitest";
import { FILE_DB_PREFIX, TEMPLATE_DB, databaseUrl, dropDatabase, withServer } from "./testDatabase.js";

// Runs before each test file (vitest `setupFiles`): copies the migrated
// template into a database of the file's own and points DATABASE_URL at it
// before the file imports the Prisma client, then drops it when the file is
// done. A copy from a template is a file-level clone, far faster than
// migrating each one.
const name = `${FILE_DB_PREFIX}${randomUUID().replaceAll("-", "").slice(0, 12)}`;

await withServer((server) =>
  server.query(`CREATE DATABASE ${pg.escapeIdentifier(name)} TEMPLATE ${pg.escapeIdentifier(TEMPLATE_DB)}`),
);
process.env.DATABASE_URL = databaseUrl(name);

afterAll(async () => {
  const { prisma } = await import("@ready-check/core/db.js");
  await prisma.$disconnect();
  await withServer((server) => dropDatabase(server, name));
});
