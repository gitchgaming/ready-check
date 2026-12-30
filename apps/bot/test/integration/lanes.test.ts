import { mkdtempSync, readdirSync, cpSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GHOST_LOCK_PATH } from "@ready-check/core/ghosts.js";
import { RELEASE_LOCK_PATH, branchDatabaseUrl, prepareBranchDb, wipeStagingOnce } from "../../src/lib/lanes.js";
import { FILE_DB_PREFIX, TEMPLATE_DB, databaseUrl, dropDatabase, withServer } from "../../../../test/testDatabase.js";

// A "staging" database of this test's own, copied from the migrated template,
// with one team in it. Names carry the per-file prefix, so a crashed run's
// leftovers are cleaned up by globalSetup.
const MIGRATIONS = "packages/core/prisma/migrations";
let staging: string;
let stagingUrl: string;

async function query<T extends pg.QueryResultRow>(url: string, sql: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

const teams = async (url: string) =>
  (await query<{ name: string }>(url, `SELECT name FROM "Guild" ORDER BY name`)).map((r) => r.name);

beforeEach(async () => {
  staging = `${FILE_DB_PREFIX}lanes_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  stagingUrl = databaseUrl(staging);
  await withServer((server) =>
    server.query(`CREATE DATABASE ${pg.escapeIdentifier(staging)} TEMPLATE ${pg.escapeIdentifier(TEMPLATE_DB)}`),
  );
  await query(
    stagingUrl,
    `INSERT INTO "Guild" (id, "serverId", name, timezone) VALUES (gen_random_uuid(), 'g', 'Staging Team', 'America/New_York')`,
  );
});

afterEach(async () => {
  await withServer(async (server) => {
    await dropDatabase(server, `${staging}_branch`);
    await dropDatabase(server, staging);
  });
});

describe("branchDatabaseUrl", () => {
  it("names the branch database after staging's, on the same server", () => {
    expect(branchDatabaseUrl("postgresql://u:p@postgres.railway.internal:5432/railway")).toBe(
      "postgresql://u:p@postgres.railway.internal:5432/railway_branch",
    );
  });
});

describe("prepareBranchDb", () => {
  it("copies the staging database and leaves the original alone", async () => {
    const note = await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1");
    expect(note).toMatch(/^copied/);
    const branchUrl = branchDatabaseUrl(stagingUrl);
    expect(await teams(branchUrl)).toEqual(["Staging Team"]);

    await query(branchUrl, `UPDATE "Guild" SET name = 'Changed on the branch'`);
    expect(await teams(stagingUrl)).toEqual(["Staging Team"]);
  });

  it("keeps the branch database when the same deployment restarts", async () => {
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1");
    const branchUrl = branchDatabaseUrl(stagingUrl);
    await query(branchUrl, `UPDATE "Guild" SET name = 'Branch test data'`);

    expect(await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1")).toMatch(/^kept/);
    expect(await teams(branchUrl)).toEqual(["Branch test data"]);
  });

  it("recopies for a new deployment", async () => {
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1");
    const branchUrl = branchDatabaseUrl(stagingUrl);
    await query(branchUrl, `UPDATE "Guild" SET name = 'Branch test data'`);

    expect(await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-2")).toMatch(/^copied/);
    expect(await teams(branchUrl)).toEqual(["Staging Team"]);
  });

  it("starts empty when staging has a migration the branch lacks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "migrations-"));
    try {
      cpSync(MIGRATIONS, dir, { recursive: true });
      const [newest] = readdirSync(dir).filter((name) => /^\d/.test(name)).sort().reverse();
      rmSync(join(dir, newest), { recursive: true });

      const note = await prepareBranchDb(stagingUrl, dir, "dep-1");
      expect(note).toContain(`staging has migrations this branch lacks (${newest})`);
      const tables = await query<{ n: number }>(
        branchDatabaseUrl(stagingUrl),
        "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'",
      );
      expect(tables[0].n).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("waits for staging's last sessions to close, then copies", async () => {
    const lingering = new pg.Client({ connectionString: stagingUrl });
    await lingering.connect();
    setTimeout(() => void lingering.end(), 300);

    const note = await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1", { waitMs: 5_000, retryMs: 100 });
    expect(note).toMatch(/^copied/);
    expect(await teams(branchDatabaseUrl(stagingUrl))).toEqual(["Staging Team"]);
  });

  // Postgres itself waits up to 5 seconds for a template's sessions before
  // each failed attempt, so this takes a little over 5 seconds.
  it("starts empty if staging stays busy, without touching it", { timeout: 20_000 }, async () => {
    const lingering = new pg.Client({ connectionString: stagingUrl });
    await lingering.connect();
    try {
      const note = await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1", { waitMs: 300, retryMs: 100 });
      expect(note).toMatch(/stayed busy/);
      expect((await lingering.query(`SELECT name FROM "Guild"`)).rows).toEqual([{ name: "Staging Team" }]);
    } finally {
      await lingering.end();
    }
  });
});

describe("wipeStagingOnce", () => {
  const env = (nonce?: string, name = "staging") => ({ DEPLOY_LANES: "1", RAILWAY_ENVIRONMENT_NAME: name, WIPE_STAGING_DATA: nonce });
  const tables = async (url: string) =>
    (await query<{ n: string }>(url, "SELECT count(*)::text AS n FROM pg_tables WHERE schemaname = 'public'"))[0]!.n;

  it("does nothing without a value", async () => {
    expect(await wipeStagingOnce(stagingUrl, env())).toBeNull();
    expect(await teams(stagingUrl)).toEqual(["Staging Team"]);
  });

  it("refuses outside staging, wiping nothing", async () => {
    await expect(wipeStagingOnce(stagingUrl, env("a", "production"))).rejects.toThrow(/outside staging/);
    await expect(wipeStagingOnce(stagingUrl, { ...env("a"), DEPLOY_LANES: undefined })).rejects.toThrow(/outside staging/);
    expect(await teams(stagingUrl)).toEqual(["Staging Team"]);
  });

  it("refuses in a release build, even on staging", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rc-release-"));
    const lock = join(dir, "no-ghosts");
    writeFileSync(lock, "");
    try {
      await expect(wipeStagingOnce(stagingUrl, env("a"), lock)).rejects.toThrow(/release build/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(await teams(stagingUrl)).toEqual(["Staging Team"]);
  });

  it("looks for the same file as the ghosts' lock", () => {
    expect(RELEASE_LOCK_PATH).toBe(GHOST_LOCK_PATH);
  });

  it("empties staging's database and the branch copy once per value", async () => {
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1");
    expect(await wipeStagingOnce(stagingUrl, env("first"))).toMatch(/wiped/);
    expect(await tables(stagingUrl)).toBe("0");
    expect(await withServer(async (s) => (await s.query("SELECT 1 FROM pg_database WHERE datname = $1", [`${staging}_branch`])).rowCount)).toBe(0);

    // Set up again; the same value never wipes twice, a new one does.
    await query(stagingUrl, "CREATE TABLE kept (x int)");
    expect(await wipeStagingOnce(stagingUrl, env("first"))).toBeNull();
    expect(await tables(stagingUrl)).toBe("1");
    expect(await wipeStagingOnce(stagingUrl, env("second"))).toMatch(/wiped/);
    expect(await tables(stagingUrl)).toBe("0");
  });
});

describe("prepareBranchDb with keep", () => {
  it("keeps the branch database's data across deploys", async () => {
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1", { keep: true }); // first time: a copy
    const branchUrl = branchDatabaseUrl(stagingUrl);
    await query(branchUrl, `INSERT INTO "Guild" (id, "serverId", name, timezone) VALUES (gen_random_uuid(), 'g', 'Set Up By Hand', 'UTC')`);
    expect(await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-2", { keep: true })).toMatch(/kept .*KEEP_BRANCH_DATA/);
    expect(await teams(branchUrl)).toEqual(["Set Up By Hand", "Staging Team"]);
    // Without it, the next deploy copies staging again.
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-3");
    expect(await teams(branchUrl)).toEqual(["Staging Team"]);
  });

  it("refuses, keeping the data, when the branch database has migrations this tree lacks", async () => {
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1", { keep: true });
    const branchUrl = branchDatabaseUrl(stagingUrl);
    const dir = mkdtempSync(join(tmpdir(), "migrations-"));
    try {
      for (const name of readdirSync(MIGRATIONS).filter((n) => n !== "20270101000000_call_outs")) cpSync(join(MIGRATIONS, name), join(dir, name), { recursive: true });
      await expect(prepareBranchDb(stagingUrl, dir, "dep-2", { keep: true })).rejects.toThrow(/KEEP_BRANCH_DATA/);
      expect(await teams(branchUrl)).toEqual(["Staging Team"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
