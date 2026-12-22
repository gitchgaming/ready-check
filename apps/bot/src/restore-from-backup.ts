import "dotenv/config";
import { backupConfig } from "./lib/backup.js";
import { restoreRequest, runRestore } from "./lib/restore.js";

// Runs in the container after the pre-deploy backup and before migrations
// (docker-start.sh), and only does something while the Restore workflow has
// set RESTORE_BACKUP (see lib/restore.ts). The workflow reads the outcome
// from this deployment's logs: "Restore finished:" or "Restore failed:".

async function main() {
  const request = restoreRequest(process.env);
  if (!request) return;
  const config = backupConfig(process.env);
  if (!config) throw new Error("the BACKUP_* variables must be set to download the backup.");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set.");
  console.log(`Restore finished: ${await runRestore(request, config, url, process.env.RAILWAY_DEPLOYMENT_ID)}`);
}

main().catch((err: unknown) => {
  console.error(`Restore failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
