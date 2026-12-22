import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

const TEST_DB = "packages/core/prisma/test.db";

/** Rebuilds the test database from the committed migrations once per run. */
export default function setup() {
  const url = `file:./${TEST_DB}`;
  for (const suffix of ["", "-journal"]) rmSync(`${TEST_DB}${suffix}`, { force: true });
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
}
