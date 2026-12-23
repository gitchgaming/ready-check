import pg from "pg";

// The tests' Postgres. TEST_DATABASE_URL points them at a server (CI sets it
// to its Postgres service); without it they start their own on this machine
// (localPostgres.ts). Its database name is the template: globalSetup migrates
// it once per run, and each test file gets its own copy (`<template>_f_<id>`,
// see databasePerFile.ts), so files can run in parallel without seeing each
// other's rows.

/** The Postgres the tests start for themselves when TEST_DATABASE_URL isn't set. */
export const LOCAL_POSTGRES = { host: "127.0.0.1", port: 54329, user: "postgres", password: "postgres" };

export const USES_LOCAL_POSTGRES = !process.env.TEST_DATABASE_URL;

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  `postgresql://${LOCAL_POSTGRES.user}:${LOCAL_POSTGRES.password}@${LOCAL_POSTGRES.host}:${LOCAL_POSTGRES.port}/ready_check_test`;

export const TEMPLATE_DB = decodeURIComponent(new URL(TEST_DATABASE_URL).pathname.slice(1));

/** The prefix every per-file copy's name starts with. */
export const FILE_DB_PREFIX = `${TEMPLATE_DB}_f_`;

/** The app user's password in tests (the user itself is created by globalSetup). */
export const APP_PASSWORD = "app";

/** The same database as `url`, as the app user (C3), which every test runs as. */
export function asAppUser(url: string): string {
  const parsed = new URL(url);
  parsed.username = "ready_check_app";
  parsed.password = APP_PASSWORD;
  return parsed.toString();
}

/**
 * Runs one statement on this test file's database as the owner, for what the
 * app user may not do (emptying the audit tables between tests).
 */
export async function ownerSql(query: string, values: unknown[] = []): Promise<pg.QueryResult> {
  const url = process.env.OWNER_DATABASE_URL;
  if (!url) throw new Error("OWNER_DATABASE_URL is set by test/databasePerFile.ts.");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(query, values);
  } finally {
    await client.end();
  }
}

/** The URL of another database on the same server. */
export function databaseUrl(name: string): string {
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.toString();
}

/** Runs `fn` with a connection to the server's maintenance database. */
export async function withServer<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl("postgres") });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Drops a database even if something is still connected to it. */
export async function dropDatabase(client: pg.Client, name: string): Promise<void> {
  await client.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(name)} WITH (FORCE)`);
}
