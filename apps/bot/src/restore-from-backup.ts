import "dotenv/config";
import { backupConfig } from "./lib/backup.js";
import { RestoreError, restoreRequest, runRestore } from "./lib/restore.js";

// Runs in the container after the pre-deploy backup and before migrations
// (docker-start.sh), and only does something while the Restore workflow has
// set RESTORE_BACKUP (see lib/restore.ts). The workflow reads the outcome
// from this deployment's logs, the "Restore finished:" or "Restore failed"
// line. Actions logs are public, so that line names only the stage that
// failed; the details (psql's errors can quote rows) go on the next line,
// which only Railway's logs show.

async function main() {
  if (!process.env.RESTORE_BACKUP?.trim()) return;
  const config = backupConfig(process.env);
  if (!config) throw new RestoreError("check", "the BACKUP_* variables must be set to download the backup.");
  const url = process.env.DATABASE_URL;
  if (!url) throw new RestoreError("check", "DATABASE_URL must be set.");
  let request;
  try {
    request = restoreRequest(process.env, config.prefix)!;
  } catch (err) {
    throw new RestoreError("check", err);
  }
  console.log(`Restore finished: ${await runRestore(request, config, url)}`);
}

main().catch((err: unknown) => {
  const stage = err instanceof RestoreError ? err.stage : "unknown";
  console.error(`Restore failed at the ${stage} step; the details are on the next line of the deployment's logs on Railway.`);
  console.error(err instanceof RestoreError ? err.message : err);
  process.exit(1);
});
