import "dotenv/config";
import { backupConfig, deployKey, runBackup } from "./lib/backup.js";

// Runs in the container before a restore and `prisma migrate deploy`
// (docker-start.sh), so every deploy leaves a copy from before its migrations
// (and before a restore replaces anything). Does nothing without the
// BACKUP_* variables (staging).
const config = backupConfig(process.env);
const url = process.env.DATABASE_URL;
if (config && url) {
  const key = deployKey(config.prefix, new Date());
  await runBackup(config, url, [key]);
  console.log(`Database backed up to ${key} before migrating.`);
}
