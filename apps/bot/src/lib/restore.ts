import pg from "pg";
import { BACKUP_SUFFIX, type BackupConfig, decryptBackup, downloadBackup } from "./backup.js";
import { databaseName, maintenanceUrl, pgTool, runTool, withClient, withDatabaseName } from "./postgres.js";

// Putting a backup back. The Restore workflow (.github/workflows/restore.yml)
// sets two variables on the service and redeploys it; the next boot runs this
// (restore-from-backup.ts) before migrations:
//
// - RESTORE_BACKUP: where to restore, a colon, and which backup:
//   `scratch:prod/daily/tue.dump.age` (into `<database>_restore`, beside the
//   live database, to look at or check) or `live:…` (replaces the live
//   database).
// - RESTORE_AGE_IDENTITY: the backup key's private half, the only thing that
//   opens a backup. The workflow removes both variables and redeploys again
//   once the restore is done, so the key never stays on the service.

export type RestoreTarget = "scratch" | "live";

export interface RestoreRequest {
  target: RestoreTarget;
  /** The backup's key in the bucket, e.g. prod/daily/tue.dump.age. */
  key: string;
  identity: string;
}

/** Null when no restore was asked for (every normal boot). Throws on a malformed request, naming what's wrong. */
export function restoreRequest(env: NodeJS.ProcessEnv): RestoreRequest | null {
  const raw = env.RESTORE_BACKUP?.trim();
  if (!raw) return null;
  const match = /^(scratch|live):(.+)$/.exec(raw);
  if (!match) throw new Error(`RESTORE_BACKUP must be "scratch:<backup>" or "live:<backup>", not "${raw}".`);
  const [, target, key] = match;
  if (!key.endsWith(BACKUP_SUFFIX) || key.includes("..") || key.startsWith("/")) {
    throw new Error(`RESTORE_BACKUP must name a backup in the bucket, like prod/daily/tue${BACKUP_SUFFIX}, not "${key}".`);
  }
  const identity = env.RESTORE_AGE_IDENTITY?.trim();
  if (!identity) throw new Error("RESTORE_AGE_IDENTITY (the backup key's private half) must be set to restore.");
  return { target: target as RestoreTarget, key, identity };
}

/** The scratch restore's database: the live one's name plus `_restore`, on the same server. */
export function scratchDatabaseUrl(databaseUrl: string): string {
  return withDatabaseName(databaseUrl, `${databaseName(databaseUrl)}_restore`);
}

/** What a restore writes as its database's comment, so a restart of the same deployment doesn't restore again. */
export function restoreMarker(key: string, deploymentId: string | undefined): string {
  return `restored ${key}${deploymentId ? ` by deployment ${deploymentId}` : ""}`;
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
 * deployment: a restart of the deployment that already restored skips it,
 * so a crash later in the boot can't restore over newer writes. Returns a
 * line for the boot log.
 */
export async function runRestore(
  request: RestoreRequest,
  config: BackupConfig,
  databaseUrl: string,
  deploymentId: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const targetUrl = request.target === "live" ? databaseUrl : scratchDatabaseUrl(databaseUrl);
  const target = databaseName(targetUrl);
  const marker = restoreMarker(request.key, deploymentId);

  if (deploymentId) {
    const comment = await databaseComment(targetUrl).catch(() => null);
    if (comment === marker) return `skipped: ${target} already holds ${request.key} (same deployment restarted)`;
  }

  const dump = await decryptBackup(await downloadBackup(config, request.key, fetchImpl), request.identity);
  if (request.target === "scratch") {
    await withClient(maintenanceUrl(databaseUrl), async (server) => {
      await server.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(target)} WITH (FORCE)`);
      await server.query(`CREATE DATABASE ${pg.escapeIdentifier(target)}`);
    });
  }
  await loadDump(dump, targetUrl, marker);

  const counts = Object.entries(await tableCounts(targetUrl))
    .map(([table, n]) => `${table} ${n}`)
    .join(", ");
  return `restored ${request.key} into ${request.target === "live" ? "the live database" : "the scratch database"} ${target} (rows: ${counts || "no tables"})`;
}
