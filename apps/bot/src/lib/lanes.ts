import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { databaseName, maintenanceUrl, withClient, withDatabaseName } from "./postgres.js";

// Staging runs one Railway service in two lanes. The main lane is Railway's
// GitHub deploy of `main` and uses the staging database. The branch lane is a
// `railway up` of any working tree (`npm run deploy:branch`) and uses a
// throwaway copy of it, a database of its own on the same Postgres server
// (`<staging>_branch`), so branch migrations never touch the staging database.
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

/** The branch lane's database: staging's, with `_branch` on its name, on the same server. */
export function branchDatabaseUrl(stagingUrl: string): string {
  return withDatabaseName(stagingUrl, `${databaseName(stagingUrl)}_branch`);
}

/** Postgres's "object in use": the template database has other sessions. */
const OBJECT_IN_USE = "55006";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface CopyOptions {
  /** How long to keep retrying while staging's database still has sessions (the previous deployment draining). */
  waitMs?: number;
  retryMs?: number;
  /**
   * KEEP_BRANCH_DATA=1 on staging: keep the branch database as it is across
   * deploys (only its migrations move on), so a setup done by hand survives.
   * It's still copied when it doesn't exist yet.
   */
  keep?: boolean;
}

/**
 * Replaces the branch database with a fresh copy of the staging one, once per
 * deployment: a restart of the same deployment keeps its test data (the
 * deployment id is the branch database's comment). Starts it empty instead
 * when staging has a migration the branch lacks (the branch is behind
 * `main`), since the branch couldn't migrate that copy, or when staging's
 * database stays busy too long to copy. Never writes to staging's database:
 * it only reads its migration list, then clones it from the server's
 * maintenance database. Returns a note for the boot log.
 */
export async function prepareBranchDb(
  stagingUrl: string,
  migrationsDir: string,
  deploymentId?: string,
  { waitMs = 60_000, retryMs = 2_000, keep = false }: CopyOptions = {},
): Promise<string> {
  const branchUrl = branchDatabaseUrl(stagingUrl);
  const staging = databaseName(stagingUrl);
  const branch = databaseName(branchUrl);
  if (branch === staging) throw new Error("The branch database can't be staging's.");
  const id = pg.escapeIdentifier;

  return withClient(maintenanceUrl(stagingUrl), async (server) => {
    const { rows } = await server.query<{ comment: string | null }>(
      "SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = $1",
      [branch],
    );
    if (deploymentId && rows[0]?.comment === deploymentId) return `kept ${branch} (same deployment restarted)`;
    if (keep && rows.length > 0) {
      const ahead = await withClient(branchUrl, (db) => migrationsMissingHere(db, migrationsDir));
      if (ahead.length === 0) {
        if (deploymentId) await server.query(`COMMENT ON DATABASE ${id(branch)} IS ${pg.escapeLiteral(deploymentId)}`);
        return `kept ${branch} (KEEP_BRANCH_DATA=1)`;
      }
      throw new Error(
        `KEEP_BRANCH_DATA=1, but ${branch} has migrations this branch lacks (${ahead.join(", ")}). ` +
          "Merge main into the branch, or unset KEEP_BRANCH_DATA to start from a fresh copy.",
      );
    }

    const missing = await withClient(stagingUrl, (db) => migrationsMissingHere(db, migrationsDir));
    await server.query(`DROP DATABASE IF EXISTS ${id(branch)} WITH (FORCE)`);

    let note: string;
    if (missing.length > 0) {
      await server.query(`CREATE DATABASE ${id(branch)}`);
      note =
        `staging has migrations this branch lacks (${missing.join(", ")}), so the branch starts ` +
        "empty. Merge main into the branch to test with staging's data.";
    } else if (await copyByTemplate(server, staging, branch, waitMs, retryMs)) {
      note = `copied ${staging} to ${branch}`;
    } else {
      await server.query(`CREATE DATABASE ${id(branch)}`);
      note = `${staging} stayed busy for ${Math.round(waitMs / 1000)}s, so the branch starts empty`;
    }
    if (deploymentId) {
      await server.query(`COMMENT ON DATABASE ${id(branch)} IS ${pg.escapeLiteral(deploymentId)}`);
    }
    return note;
  });
}

/** The migrations staging has applied that this tree doesn't have. */
async function migrationsMissingHere(db: pg.Client, migrationsDir: string): Promise<string[]> {
  const { rows } = await db.query<{ present: boolean }>(
    "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present",
  );
  if (!rows[0]?.present) return [];
  const applied = await db.query<{ migration_name: string }>(
    "SELECT migration_name FROM _prisma_migrations WHERE rolled_back_at IS NULL",
  );
  return applied.rows.map((r) => r.migration_name).filter((name) => !existsSync(join(migrationsDir, name)));
}

/**
 * Copies `source` to `target` with CREATE DATABASE … TEMPLATE: a file-level
 * clone that only reads `source`, but needs it to have no other sessions. The
 * previous deployment may still be draining, so this retries until `waitMs`
 * (Postgres itself also waits up to 5 seconds per attempt); false if `source`
 * is still busy then.
 */
async function copyByTemplate(
  server: pg.Client,
  source: string,
  target: string,
  waitMs: number,
  retryMs: number,
): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      await server.query(`CREATE DATABASE ${pg.escapeIdentifier(target)} TEMPLATE ${pg.escapeIdentifier(source)}`);
      return true;
    } catch (err) {
      if ((err as { code?: string }).code !== OBJECT_IN_USE) throw err;
      if (Date.now() >= deadline) return false;
      await sleep(retryMs);
    }
  }
}

/** A release build holds this file (core's GHOST_LOCK_PATH; a test keeps them equal), so this lib needn't load core's database. */
export const RELEASE_LOCK_PATH = "deploy/no-ghosts";

/**
 * Staging only: empties staging's database (and the branch lane's copy) once
 * for each new value of WIPE_STAGING_DATA, so the owner can try setting up from
 * nothing. The value is remembered as the staging database's comment, so a
 * restart or a later deploy with the same value never wipes again. Refuses
 * anywhere but a Railway environment named "staging" with lanes on, and in a
 * release build (the image holds `deploy/no-ghosts`, as for ghosts), so neither
 * a copied variable nor a renamed environment wipes production. Returns a note
 * for the boot log, or null when there's nothing to do.
 */
export async function wipeStagingOnce(
  stagingUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  releaseLockPath: string = RELEASE_LOCK_PATH,
): Promise<string | null> {
  const nonce = env.WIPE_STAGING_DATA?.trim();
  if (!nonce) return null;
  if (!lanesEnabled(env) || env.RAILWAY_ENVIRONMENT_NAME !== "staging") {
    throw new Error("WIPE_STAGING_DATA is set outside staging. Unset it: only staging's data may be wiped.");
  }
  if (existsSync(releaseLockPath)) {
    throw new Error("WIPE_STAGING_DATA is set in a release build. Unset it: only staging's data may be wiped.");
  }
  const staging = databaseName(stagingUrl);
  const branch = databaseName(branchDatabaseUrl(stagingUrl));
  const mark = `wiped:${nonce}`;
  const id = pg.escapeIdentifier;
  return withClient(maintenanceUrl(stagingUrl), async (server) => {
    const { rows } = await server.query<{ comment: string | null }>(
      "SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = $1",
      [staging],
    );
    if (rows[0]?.comment === mark) return null;
    await server.query(`DROP DATABASE IF EXISTS ${id(branch)} WITH (FORCE)`);
    await server.query(`DROP DATABASE IF EXISTS ${id(staging)} WITH (FORCE)`);
    await server.query(`CREATE DATABASE ${id(staging)}`);
    await server.query(`COMMENT ON DATABASE ${id(staging)} IS ${pg.escapeLiteral(mark)}`);
    return `wiped ${staging} and ${branch} (WIPE_STAGING_DATA=${nonce}); they start empty`;
  });
}
