import pg from "pg";

// The tests' Postgres. TEST_DATABASE_URL overrides it (CI sets it to its
// Postgres service); the default is a server on this machine. Its database
// name is the template: globalSetup migrates it once per run, and each test
// file gets its own copy (`<template>_f_<id>`, see databasePerFile.ts), so
// files can run in parallel without seeing each other's rows.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5432/ready_check_test";

export const TEMPLATE_DB = decodeURIComponent(new URL(TEST_DATABASE_URL).pathname.slice(1));

/** The prefix every per-file copy's name starts with. */
export const FILE_DB_PREFIX = `${TEMPLATE_DB}_f_`;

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
