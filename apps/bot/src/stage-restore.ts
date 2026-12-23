import { writeFileSync } from "node:fs";
import { backupConfig } from "./lib/backup.js";
import { stageRestore, unstageRestore } from "./lib/stageRestore.js";

// Run by the Restore workflow in GitHub Actions (never on Railway):
//   stage-restore stage <backup> <run id> <file>  stages the backup, writes the
//     one-run key to <file> (mode 600) and prints the copy's key
//   stage-restore unstage <run id>                deletes the copy
// Reads the bucket from the BACKUP_* variables and, to stage, the long-term
// private key from BACKUP_AGE_PRIVATE_KEY. Prints nothing secret.

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const config = backupConfig(process.env);
  if (!config) throw new Error("The BACKUP_* variables must be set.");
  if (command === "stage" && args.length === 3) {
    const [source, runId, file] = args;
    const privateKey = process.env.BACKUP_AGE_PRIVATE_KEY;
    if (!privateKey) throw new Error("BACKUP_AGE_PRIVATE_KEY must be set.");
    const { key, identity } = await stageRestore(config, source, runId, privateKey);
    writeFileSync(file, identity, { mode: 0o600 });
    process.stdout.write(key);
  } else if (command === "unstage" && args.length === 1) {
    await unstageRestore(config, args[0]);
  } else {
    throw new Error("Usage: stage-restore stage <backup> <run id> <file> | unstage <run id>");
  }
}

main().catch((err: unknown) => {
  // Only bucket and decryption errors reach here; none of them carry the backup's contents.
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
