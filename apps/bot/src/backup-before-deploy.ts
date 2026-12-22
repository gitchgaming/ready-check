import "dotenv/config";
import { backupConfig, backupsPaused } from "./lib/backup.js";

// Runs in the container before `prisma migrate deploy` (docker-start.sh), so
// every deploy leaves a copy from before its migrations. Does nothing without
// the BACKUP_* variables (staging). Paused until backups are rebuilt for
// Postgres (task B7 of the rework).
if (backupConfig(process.env)) console.log(backupsPaused);
