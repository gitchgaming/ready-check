import pg from "pg";
import { BACKUP_SUFFIX, type BackupConfig, decryptBackup, downloadBackup } from "./backup.js";
import { databaseName, maintenanceUrl, pgTool, runTool, withClient, withDatabaseName } from "./postgres.js";

// Putting a backup back. The Restore workflow (.github/workflows/restore.yml)
// first re-encrypts the chosen backup to a key made for that one run and
// uploads that copy as <prefix>/restore/<run id>.dump.age, so the long-term
// private key never leaves GitHub. Then it sets two variables on the service,
// which starts a deployment whose boot runs this (restore-from-backup.ts)
// before migrations:
//
// - RESTORE_BACKUP: `<target>:<backup>:<run id>:<unix time>`. The target is
//   `scratch` (into `<database>_restore`, beside the live database, to look
//   at or check) or `live` (replaces the live database).
// - RESTORE_AGE_IDENTITY: the one-run key that opens that copy.
//
// The workflow then deletes the copy and both variables and redeploys. A
// request is refused once its run has restored, or once it's an hour old, so
// a later redeploy or rollback that brings the variables back can't restore
// an old backup over newer data.

export type RestoreTarget = "scratch" | "live";

export interface RestoreRequest {
  target: RestoreTarget;
  /** The backup's key in the bucket, e.g. prod/restore/123.dump.age. */
  key: string;
  /** The workflow run that asked, the restore's identity across deployments. */
  runId: string;
  /** When the workflow asked. */
  issuedAt: Date;
  identity: string;
}

/** How long a request stays good: a restore that hasn't started by then never will. */
export const REQUEST_TTL_MS = 60 * 60 * 1000;

/** True when `key` names a backup in this environment's folder of the bucket. */
export function isBackupKey(key: string, prefix: string): boolean {
  return (
    key.startsWith(`${prefix}/`) && key.endsWith(BACKUP_SUFFIX) && !key.includes("..") && /^[\w./-]+$/.test(key)
  );
}

/**
 * Null when no restore was asked for (every normal boot). Throws on a
 * malformed, foreign or stale request, naming what's wrong.
 */
export function restoreRequest(env: NodeJS.ProcessEnv, prefix: string, now = new Date()): RestoreRequest | null {
  const raw = env.RESTORE_BACKUP?.trim();
  if (!raw) return null;
  const match = /^(scratch|live):([^:]+):(\d+):(\d+)$/.exec(raw);
  if (!match) throw new Error("RESTORE_BACKUP must be <scratch|live>:<backup>:<run id>:<unix time>.");
  const [, target, key, runId, seconds] = match;
  if (!isBackupKey(key, prefix)) {
    throw new Error(`RESTORE_BACKUP must name a backup under ${prefix}/ ending in ${BACKUP_SUFFIX}.`);
  }
  const issuedAt = new Date(Number(seconds) * 1000);
  const age = now.getTime() - issuedAt.getTime();
  if (age > REQUEST_TTL_MS || age < -5 * 60 * 1000) {
    throw new Error(`the request from run ${runId} was made at ${issuedAt.toISOString()}, too long ago to act on.`);
  }
  const identity = env.RESTORE_AGE_IDENTITY?.trim();
  if (!identity) throw new Error("RESTORE_AGE_IDENTITY (the key that opens the backup) must be set to restore.");
  return { target: target as RestoreTarget, key, runId, issuedAt, identity };
}

/** The scratch restore's database: the live one's name plus `_restore`, on the same server. */
export function scratchDatabaseUrl(databaseUrl: string): string {
  return withDatabaseName(databaseUrl, `${databaseName(databaseUrl)}_restore`);
}

const MARKER_PREFIX = "Restore runs:";

/** The Restore runs that have already restored into a database, read from its comment. */
export function restoredRuns(comment: string | null): string[] {
  if (!comment?.startsWith(MARKER_PREFIX)) return [];
  return comment.slice(MARKER_PREFIX.length).trim().split(/\s+/).filter(Boolean);
}

/**
 * The comment a restore leaves on its database: this run added to the ones
 * before it (the last 20), so no run listed there ever restores again.
 */
export function restoreMarker(runId: string, before: string[] = []): string {
  return `${MARKER_PREFIX} ${[...before.filter((id) => id !== runId), runId].slice(-20).join(" ")}`;
}

/** The step a restore failed at: all the workflow (whose logs are public) gets to see. */
export type RestoreStage = "check" | "download" | "decrypt" | "prepare" | "load" | "count";

export class RestoreError extends Error {
  constructor(
    readonly stage: RestoreStage,
    readonly detail: unknown,
  ) {
    super(`restore failed at ${stage}: ${detail instanceof Error ? detail.message : String(detail)}`);
  }
}

async function stage<T>(name: RestoreStage, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof RestoreError ? err : new RestoreError(name, err);
  }
}

async function databaseComment(databaseUrl: string): Promise<string | null> {
  return withClient(maintenanceUrl(databaseUrl), async (server) => {
    const { rows } = await server.query<{ comment: string | null }>(
      "SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = $1",
      [databaseName(databaseUrl)],
    );
    return rows[0]?.comment ?? null;
  });
}

/**
 * Replaces everything in `targetUrl`'s database with the dump, in one
 * transaction: if any part fails, the database is left exactly as it was.
 * pg_restore turns the archive into SQL, and psql runs it after dropping and
 * recreating the public schema (so tables a newer migration added go too, and
 * `prisma migrate deploy` then brings the restored copy up to date).
 */
export async function loadDump(dump: Uint8Array, targetUrl: string, marker: string): Promise<void> {
  const sql = await runTool(pgTool("pg_restore"), ["--no-owner", "--no-acl", "--file=-"], dump);
  const script = Buffer.concat([
    // Wait at most 30s for a running bot's open transactions to let go of the tables.
    Buffer.from("SET lock_timeout = '30s';\nDROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\n"),
    sql,
    Buffer.from(
      "\nSELECT pg_catalog.format('COMMENT ON DATABASE %I IS %L', pg_catalog.current_database(), :'marker') \\gexec\n",
    ),
  ]);
  await runTool(
    pgTool("psql"),
    ["--no-psqlrc", "--quiet", "--single-transaction", "-v", "ON_ERROR_STOP=1", "-v", `marker=${marker}`, "--file=-", `--dbname=${targetUrl}`],
    script,
  );
}

/** Row counts per table, for the log: the quick check that a restore holds what it should. */
export async function tableCounts(databaseUrl: string): Promise<Record<string, number>> {
  return withClient(databaseUrl, async (db) => {
    const { rows } = await db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
    );
    const counts: Record<string, number> = {};
    for (const { table_name } of rows) {
      const result = await db.query<{ n: string }>(`SELECT count(*) AS n FROM public.${pg.escapeIdentifier(table_name)}`);
      counts[table_name] = Number(result.rows[0].n);
    }
    return counts;
  });
}

/**
 * Runs a restore: downloads and decrypts the backup, then loads it into the
 * scratch database (recreated empty first) or the live one. Once per
 * workflow run, whatever the deployment: a restart, redeploy or rollback that
 * brings the request back skips it. Returns a line for the boot log; throws a
 * RestoreError naming the stage that failed.
 */
export async function runRestore(
  request: RestoreRequest,
  config: BackupConfig,
  databaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const targetUrl = request.target === "live" ? databaseUrl : scratchDatabaseUrl(databaseUrl);
  const target = databaseName(targetUrl);
  // The live database always exists, so a failed read there means "can't
  // tell", and a restore that can't tell must not run. A scratch database
  // may not exist yet.
  const comment =
    request.target === "live"
      ? await stage("check", () => databaseComment(targetUrl))
      : await databaseComment(targetUrl).catch(() => null);
  const before = restoredRuns(comment);
  if (before.includes(request.runId)) return `skipped: run ${request.runId} already restored into ${target}`;
  const marker = restoreMarker(request.runId, before);

  const encrypted = await stage("download", () => downloadBackup(config, request.key, fetchImpl));
  const dump = await stage("decrypt", () => decryptBackup(encrypted, request.identity));
  if (request.target === "scratch") {
    await stage("prepare", () =>
      withClient(maintenanceUrl(databaseUrl), async (server) => {
        await server.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(target)} WITH (FORCE)`);
        await server.query(`CREATE DATABASE ${pg.escapeIdentifier(target)}`);
      }),
    );
  }
  await stage("load", () => loadDump(dump, targetUrl, marker));

  const counts = Object.entries(await stage("count", () => tableCounts(targetUrl)))
    .map(([table, n]) => `${table} ${n}`)
    .join(", ");
  return `restored ${request.key} into ${request.target === "live" ? "the live database" : "the scratch database"} ${target} (rows: ${counts || "no tables"})`;
}
