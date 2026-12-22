import { mkdtempSync, readdirSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { branchDatabaseUrl, prepareBranchDb } from "../../src/lib/lanes.js";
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
  (await query<{ name: string }>(url, `SELECT name FROM "RaidTeam" ORDER BY name`)).map((r) => r.name);

beforeEach(async () => {
  staging = `${FILE_DB_PREFIX}lanes_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  stagingUrl = databaseUrl(staging);
  await withServer((server) =>
    server.query(`CREATE DATABASE ${pg.escapeIdentifier(staging)} TEMPLATE ${pg.escapeIdentifier(TEMPLATE_DB)}`),
  );
  await query(
    stagingUrl,
    `INSERT INTO "RaidTeam" (id, "guildId", "roleId", name, timezone, "channelId") VALUES ('t1', 'g', 'r', 'Staging Team', 'America/New_York', 'c')`,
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

    await query(branchUrl, `UPDATE "RaidTeam" SET name = 'Changed on the branch'`);
    expect(await teams(stagingUrl)).toEqual(["Staging Team"]);
  });

  it("keeps the branch database when the same deployment restarts", async () => {
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1");
    const branchUrl = branchDatabaseUrl(stagingUrl);
    await query(branchUrl, `UPDATE "RaidTeam" SET name = 'Branch test data'`);

    expect(await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1")).toMatch(/^kept/);
    expect(await teams(branchUrl)).toEqual(["Branch test data"]);
  });

  it("recopies for a new deployment", async () => {
    await prepareBranchDb(stagingUrl, MIGRATIONS, "dep-1");
    const branchUrl = branchDatabaseUrl(stagingUrl);
    await query(branchUrl, `UPDATE "RaidTeam" SET name = 'Branch test data'`);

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
      expect((await lingering.query(`SELECT name FROM "RaidTeam"`)).rows).toEqual([{ name: "Staging Team" }]);
    } finally {
      await lingering.end();
    }
  });
});
