import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { LOCAL_POSTGRES } from "./testDatabase.js";

// When TEST_DATABASE_URL isn't set (a Claude cloud session, a Codespace, any
// laptop), the tests bring their own Postgres: the `embedded-postgres`
// package's binaries for this platform, the same major version as Railway's,
// installed by `npm install`. Its data lives in `.postgres/` (gitignored), set
// up on the first run and kept between runs, and the server stops when the run
// ends. CI sets TEST_DATABASE_URL to its own Postgres service instead.

async function isUp(): Promise<boolean> {
  const client = new pg.Client({ ...LOCAL_POSTGRES, database: "postgres", connectionTimeoutMillis: 1000 });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}

/** Starts the local Postgres unless one is already up; returns how to stop it (if this started it). */
export async function startLocalPostgres(): Promise<() => Promise<void>> {
  if (await isUp()) return async () => {};

  const databaseDir = resolve(".postgres/data");
  const server = new EmbeddedPostgres({
    databaseDir,
    port: LOCAL_POSTGRES.port,
    user: LOCAL_POSTGRES.user,
    password: LOCAL_POSTGRES.password,
    persistent: true,
    // Postgres won't run as root, so in a root-only container (a cloud session)
    // it runs as a `postgres` user the package creates.
    createPostgresUser: process.getuid?.() === 0,
    // npm doesn't run the binaries' install script (allowScripts), so the
    // package recreates their symlinks itself.
    autoRehydrateSymlinks: true,
    onLog: () => {},
  });
  mkdirSync(resolve(".postgres"), { recursive: true });
  try {
    await server.start();
  } catch (err) {
    // A set-up data folder whose last server is still shutting down (one
    // run right after another): wait for it, then start again.
    if (existsSync(resolve(databaseDir, "PG_VERSION"))) {
      await new Promise((r) => setTimeout(r, 3000));
      if (await isUp()) return async () => {};
      try {
        await server.start();
      } catch {
        throw err;
      }
      return () => server.stop();
    }
    // First run (or a data folder from an interrupted first run): set it up.
    await server.initialise();
    await server.start();
  }
  return () => server.stop();
}
