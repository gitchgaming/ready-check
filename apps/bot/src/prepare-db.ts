import {
  branchDatabaseUrl,
  chooseLane,
  deployLabel,
  lanesEnabled,
  prepareBranchDb,
  readDeployInfo,
  wipeStagingOnce,
} from "./lib/lanes.js";
import { redactUrl } from "./lib/postgres.js";

// Runs first in the container (docker-start.sh) and prints the DATABASE_URL
// the rest of the boot uses. Without DEPLOY_LANES=1 (production) it passes
// DATABASE_URL through. On staging it picks the lane's database (see lanes.ts).
// Logs go to stderr; stdout carries only the URL (so no dotenv, which logs to
// stdout; the container has no .env anyway).

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set.");
  if (!lanesEnabled()) {
    process.stdout.write(url);
    return;
  }

  const wiped = await wipeStagingOnce(url);
  if (wiped) console.error(`Staging: ${wiped}`);

  const info = readDeployInfo();
  const label = deployLabel(process.env, info);
  if (chooseLane(process.env, info) === "main") {
    console.error(`Main lane (${label}): using ${redactUrl(url)}`);
    process.stdout.write(url);
    return;
  }

  const note = await prepareBranchDb(url, "packages/core/prisma/migrations", process.env.RAILWAY_DEPLOYMENT_ID, {
    keep: process.env.KEEP_BRANCH_DATA === "1",
  });
  console.error(`Branch lane (${label}): ${note}`);
  process.stdout.write(branchDatabaseUrl(url));
}

main().catch((err: unknown) => {
  console.error("Preparing the database failed:", err);
  process.exit(1);
});
