import { chooseLane, deployLabel, lanesEnabled, readDeployInfo } from "./lib/lanes.js";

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

  const info = readDeployInfo();
  const label = deployLabel(process.env, info);
  if (chooseLane(process.env, info) === "main") {
    console.error(`Main lane (${label}): using ${url}`);
    process.stdout.write(url);
    return;
  }

  // The SQLite lane copied staging's database file; on Postgres the branch
  // lane needs a database of its own (task B5 of the rework). Until then it
  // stops here, so a branch deploy can never migrate staging's database.
  throw new Error(
    `Branch lane (${label}): branch deploys have no database of their own on Postgres yet, ` +
      "so this one stops rather than use staging's. Put main back with `npm run deploy:staging`.",
  );
}

main().catch((err: unknown) => {
  console.error("Preparing the database failed:", err);
  process.exit(1);
});
