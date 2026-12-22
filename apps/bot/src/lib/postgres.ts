import { spawn } from "node:child_process";
import { join } from "node:path";
import pg from "pg";

// Small helpers shared by the staging lanes (lanes.ts), backups (backup.ts)
// and restores (restore.ts): database URLs, one-off sessions, and running
// Postgres's own client tools (pg_dump, pg_restore, psql).

/** A database URL with its password hidden, for logs. */
export function redactUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.password) parsed.password = "***";
  return parsed.toString();
}

/** The database a URL names. */
export function databaseName(url: string): string {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!name) throw new Error("DATABASE_URL must name its database.");
  return name;
}

/** The same server and credentials, another database. */
export function withDatabaseName(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(name)}`;
  return parsed.toString();
}

/** The server's maintenance database, for creating, copying and dropping the others. */
export const maintenanceUrl = (url: string) => withDatabaseName(url, "postgres");

/** Runs `fn` with a session on `url`, closed afterwards. */
export async function withClient<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * A Postgres client tool: from PG_BIN if set (the tests point it at a
 * version-18 install), else from PATH (the image's postgresql18-client).
 * pg_dump refuses a server newer than itself, so it must be 18 or later.
 */
export function pgTool(name: "pg_dump" | "pg_restore" | "psql", env: NodeJS.ProcessEnv = process.env): string {
  return env.PG_BIN ? join(env.PG_BIN, name) : name;
}

/**
 * Runs a client tool with `input` on stdin and returns its stdout. Fails with
 * its stderr, which names the database and host but never the password (the
 * tools take it from the URL and don't print it).
 */
export function runTool(command: string, args: string[], input?: Uint8Array): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${command} exited with ${code}: ${Buffer.concat(err).toString().trim()}`));
    });
    // A tool that exits early closes stdin; its exit code tells the story.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
