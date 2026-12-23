import { AwsClient } from "aws4fetch";
import { Decrypter, Encrypter } from "age-encryption";
import { BACKUP_RECIPIENT } from "./backupRecipient.js";
import { pgTool, runTool } from "./postgres.js";

// Database backups: a pg_dump of the whole database, encrypted with age to
// the backup key's public half (backupRecipient.ts), uploaded to a Railway
// bucket. The bot can make backups but can't read them; restore.ts opens one
// with the private half, which only the Restore workflow hands it.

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

/** A pg_dump custom-format archive, age-encrypted. */
export const BACKUP_SUFFIX = ".dump.age";

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * The keys a routine backup is written to. Names repeat, so old copies are
 * overwritten instead of deleted: one per weekday (the last 7 days) and one per
 * month (the latest of each of the last 12 months). Dates are UTC.
 */
export function dailyKeys(prefix: string, now: Date): string[] {
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return [`${prefix}/daily/${WEEKDAYS[now.getUTCDay()]}${BACKUP_SUFFIX}`, `${prefix}/monthly/${month}${BACKUP_SUFFIX}`];
}

/**
 * The key for the copy taken at boot, before migrations run. Each deploy gets
 * its own (they're rare and small), so the bot's routine backups can never
 * overwrite the last copy from before a migration.
 */
export function deployKey(prefix: string, now: Date): string {
  return `${prefix}/deploys/${now.toISOString().slice(0, 19).replaceAll(":", "-")}Z${BACKUP_SUFFIX}`;
}

/** Virtual-hosted-style object URL (https://<bucket>.<endpoint host>/<key>). */
export function objectUrl(config: BackupConfig, key: string): string {
  const endpoint = new URL(config.endpoint);
  endpoint.hostname = `${config.bucket}.${endpoint.hostname}`;
  endpoint.pathname = `/${key}`;
  return endpoint.toString();
}

/**
 * The whole database as a pg_dump custom-format archive (compressed, and
 * restorable table by table). pg_dump reads one consistent snapshot while
 * the bot keeps writing. Ownership and grants are left out, so it restores
 * into any database whatever its owner.
 */
export function dumpDatabase(databaseUrl: string): Promise<Buffer> {
  return runTool(pgTool("pg_dump"), ["--format=custom", "--no-owner", "--no-acl", `--dbname=${databaseUrl}`]);
}

/** Encrypts a backup so that only the backup key's private half opens it. */
export async function encryptBackup(plain: Uint8Array, recipient = BACKUP_RECIPIENT): Promise<Uint8Array> {
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  return encrypter.encrypt(plain);
}

/** Opens a backup with the private key (an `AGE-SECRET-KEY-…` line). */
export async function decryptBackup(encrypted: Uint8Array, identity: string): Promise<Uint8Array> {
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity.trim());
  try {
    return await decrypter.decrypt(encrypted);
  } catch (err) {
    throw new Error(`Couldn't decrypt the backup (is it the right private key?): ${(err as Error).message}`);
  }
}

/** Dumps the database, encrypts it and uploads it under each of `keys`. */
export async function runBackup(
  config: BackupConfig,
  databaseUrl: string,
  keys: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const encrypted = await encryptBackup(await dumpDatabase(databaseUrl));
  await uploadBackup(config, encrypted, keys, "application/octet-stream", fetchImpl);
}

function bucketClient(config: BackupConfig): AwsClient {
  return new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    service: "s3",
  });
}

/** Downloads one backup, still encrypted. */
export async function downloadBackup(
  config: BackupConfig,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  const request = await bucketClient(config).sign(objectUrl(config, key), { method: "GET" });
  const res = await fetchImpl(request);
  if (!res.ok) throw new Error(`Backup download of ${key} failed: ${res.status} ${await res.text()}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Deletes one object (the Restore workflow's one-run copy). Deleting one that's already gone succeeds. */
export async function deleteBackup(config: BackupConfig, key: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const request = await bucketClient(config).sign(objectUrl(config, key), { method: "DELETE" });
  const res = await fetchImpl(request);
  if (!res.ok && res.status !== 404) throw new Error(`Deleting ${key} failed: ${res.status} ${await res.text()}`);
}

/** Uploads a backup under each of `keys`. */
export async function uploadBackup(
  config: BackupConfig,
  body: Uint8Array,
  keys: string[],
  contentType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const aws = bucketClient(config);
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
