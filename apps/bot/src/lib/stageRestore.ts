import { generateHybridIdentity, identityToRecipient } from "age-encryption";
import { type BackupConfig, decryptBackup, deleteBackup, downloadBackup, encryptBackup, uploadBackup } from "./backup.js";
import { isBackupKey } from "./restore.js";

// The Restore workflow's side of a restore, run in GitHub Actions, the only
// place the long-term private key is used: it opens the chosen backup,
// re-encrypts it to a key made for this one run, and uploads that copy for
// the service to restore. The service only ever gets the one-run key, so a
// leak on Railway during a restore exposes that one copy, not every backup.
// Afterwards the workflow deletes the copy (unstageRestore).

/** Where a run's copy goes: <prefix>/restore/<run id>.dump.age. */
export function stagedKey(prefix: string, runId: string): string {
  if (!/^\d+$/.test(runId)) throw new Error("The run id must be a number.");
  return `${prefix}/restore/${runId}.dump.age`;
}

/** Stages `source` for run `runId`. Returns the copy's key and the one-run key (an AGE-SECRET-KEY line) that opens it. */
export async function stageRestore(
  config: BackupConfig,
  source: string,
  runId: string,
  longTermIdentity: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ key: string; identity: string }> {
  if (!isBackupKey(source, config.prefix)) {
    throw new Error(`Name a backup under ${config.prefix}/ ending in .dump.age, like ${config.prefix}/daily/tue.dump.age.`);
  }
  const dump = await decryptBackup(await downloadBackup(config, source, fetchImpl), longTermIdentity);
  const identity = await generateHybridIdentity();
  const key = stagedKey(config.prefix, runId);
  await uploadBackup(config, await encryptBackup(dump, await identityToRecipient(identity)), [key], "application/octet-stream", fetchImpl);
  return { key, identity };
}

/** Deletes run `runId`'s copy. */
export function unstageRestore(config: BackupConfig, runId: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  return deleteBackup(config, stagedKey(config.prefix, runId), fetchImpl);
}
