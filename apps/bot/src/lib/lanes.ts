import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Staging runs one Railway service in two lanes. The main lane is Railway's
// GitHub deploy of `main` and uses the staging database. The branch lane is a
// `railway up` of any working tree (`npm run deploy:branch`) and must never use
// it, so branch migrations never touch the staging database. Until the branch
// lane gets its own Postgres database (task B5 of the rework), prepare-db
// refuses to boot it.
// Only one lane runs at a time: a service has one active deployment.
// Lanes apply only where DEPLOY_LANES=1 (staging); production ignores them.

/** Written by `deploy:branch` into the uploaded tree; its presence marks a branch deploy. */
export type DeployInfo = { branch: string; commit: string; dirty: boolean; deployedAt: string };

export const DEPLOY_INFO_FILE = "deploy-info.json";
/** Where the Docker image keeps the marker (see Dockerfile). */
export const DEPLOY_INFO_PATH = join("deploy", DEPLOY_INFO_FILE);

export type Lane = "main" | "branch";

export function lanesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DEPLOY_LANES === "1";
}

export function readDeployInfo(path = DEPLOY_INFO_PATH): DeployInfo | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as DeployInfo;
}

/**
 * The main lane needs positive proof: a GitHub deploy of `main` with no branch
 * marker. Anything else runs on the copy, so a misdetection can only cost
 * test data, never the staging database.
 */
export function chooseLane(env: NodeJS.ProcessEnv, info: DeployInfo | null): Lane {
  return !info && env.RAILWAY_GIT_BRANCH === "main" ? "main" : "branch";
}

/** Short label for logs and the bot's status, e.g. "main @ 1a2b3c4" or "my-branch @ 1a2b3c4*". */
export function deployLabel(env: NodeJS.ProcessEnv, info: DeployInfo | null): string {
  if (info) return `${info.branch} @ ${info.commit.slice(0, 7)}${info.dirty ? "*" : ""}`;
  const sha = env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? "unknown";
  return `${env.RAILWAY_GIT_BRANCH ?? "unknown branch"} @ ${sha}`;
}
