import { AwsClient } from "aws4fetch";

// The bucket side of backups: where they go and how they upload. Taking the
// copy itself (pg_dump, encrypted) arrives with task B7 of the rework; until
// then the boot and the daily timer skip backups (see backupsPaused).

/** Where backups go: a Railway bucket (S3-compatible), wired in through BACKUP_* variables. */
export interface BackupConfig {
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Folder in the bucket, so environments could share one ("prod" by default). */
  prefix: string;
}

/** Null when backups aren't set up (local dev, staging), so the bot runs without them. */
export function backupConfig(env: NodeJS.ProcessEnv): BackupConfig | null {
  const { BACKUP_BUCKET, BACKUP_ENDPOINT, BACKUP_ACCESS_KEY_ID, BACKUP_SECRET_ACCESS_KEY } = env;
  if (!BACKUP_BUCKET || !BACKUP_ENDPOINT || !BACKUP_ACCESS_KEY_ID || !BACKUP_SECRET_ACCESS_KEY) return null;
  return {
    bucket: BACKUP_BUCKET,
    endpoint: BACKUP_ENDPOINT.replace(/\/+$/, ""),
    region: env.BACKUP_REGION || "auto",
    accessKeyId: BACKUP_ACCESS_KEY_ID,
    secretAccessKey: BACKUP_SECRET_ACCESS_KEY,
    prefix: env.BACKUP_PREFIX || "prod",
  };
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * The keys a routine backup is written to. Names repeat, so old copies are
 * overwritten instead of deleted: one per weekday (the last 7 days) and one per
 * month (the latest of each of the last 12 months). Dates are UTC.
 */
export function dailyKeys(prefix: string, now: Date): string[] {
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return [`${prefix}/daily/${WEEKDAYS[now.getUTCDay()]}.db`, `${prefix}/monthly/${month}.db`];
}

/**
 * The key for the copy taken at boot, before migrations run. Each deploy gets
 * its own (they're rare and small), so the bot's routine backups can never
 * overwrite the last copy from before a migration.
 */
export function deployKey(prefix: string, now: Date): string {
  return `${prefix}/deploys/${now.toISOString().slice(0, 19).replaceAll(":", "-")}Z.db`;
}

/** Virtual-hosted-style object URL (https://<bucket>.<endpoint host>/<key>). */
export function objectUrl(config: BackupConfig, key: string): string {
  const endpoint = new URL(config.endpoint);
  endpoint.hostname = `${config.bucket}.${endpoint.hostname}`;
  endpoint.pathname = `/${key}`;
  return endpoint.toString();
}

/** Why backups are skipped until they're rebuilt for Postgres (task B7). */
export const backupsPaused =
  "Backups are paused: the SQLite copy is gone and the Postgres one (encrypted pg_dump) isn't built yet.";

/** Uploads a backup under each of `keys`. */
export async function uploadBackup(
  config: BackupConfig,
  body: Uint8Array,
  keys: string[],
  contentType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const aws = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    service: "s3",
  });
  for (const key of keys) {
    const request = await aws.sign(objectUrl(config, key), {
      method: "PUT",
      body,
      headers: { "Content-Type": contentType },
    });
    const res = await fetchImpl(request);
    if (!res.ok) throw new Error(`Backup upload of ${key} failed: ${res.status} ${await res.text()}`);
  }
}
