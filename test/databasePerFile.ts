import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll } from "vitest";
import { FILE_DB_PREFIX, TEMPLATE_DB, asAppUser, databaseUrl, dropDatabase, withServer } from "./testDatabase.js";

// Runs before each test file (vitest `setupFiles`): copies the migrated
// template into a database of the file's own and points DATABASE_URL at it
// (as the app user) before the file imports the Prisma client, then drops it
// when the file is done. A copy from a template is a file-level clone, far faster than
// migrating each one.
const name = `${FILE_DB_PREFIX}${randomUUID().replaceAll("-", "").slice(0, 12)}`;

await withServer((server) =>
  server.query(`CREATE DATABASE ${pg.escapeIdentifier(name)} TEMPLATE ${pg.escapeIdentifier(TEMPLATE_DB)}`),
);
// Tests run as the app user, so a missing grant fails here, not on Railway.
// The owner's URL is kept for ownerSql and the backup tests.
process.env.OWNER_DATABASE_URL = databaseUrl(name);
process.env.DATABASE_URL = asAppUser(databaseUrl(name));

afterAll(async () => {
  const { prisma } = await import("@ready-check/core/db.js");
  await prisma.$disconnect();
  await withServer((server) => dropDatabase(server, name));
});
