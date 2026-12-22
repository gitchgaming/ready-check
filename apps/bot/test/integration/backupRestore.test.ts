import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { generateHybridIdentity, identityToRecipient } from "age-encryption";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { backupConfig, decryptBackup, dumpDatabase, encryptBackup, runBackup } from "../../src/lib/backup.js";
import { pgTool } from "../../src/lib/postgres.js";
import { runRestore, scratchDatabaseUrl, type RestoreRequest } from "../../src/lib/restore.js";
import { FILE_DB_PREFIX, TEMPLATE_DB, databaseUrl, dropDatabase, withServer } from "../../../../test/testDatabase.js";

// Backups and restores end to end, with Postgres's real client tools
// (pg_dump, pg_restore and psql, version 18 or later) and the bucket faked.
// The tools come from PG_BIN or PATH; without them these tests skip, except
// in CI, which installs them, so they can never be skipped there.
function pgToolsMajor(): number | null {
  try {
    const out = execFileSync(pgTool("pg_dump"), ["--version"], { encoding: "utf8" });
    return Number(/(\d+)\./.exec(out)?.[1] ?? 0);
  } catch {
    return null;
  }
}
const major = pgToolsMajor();
const haveTools = major !== null && major >= 18;
if (process.env.CI && !haveTools) throw new Error("CI must have the Postgres 18 client tools (pg_dump) for these tests.");

const config = backupConfig({
  BACKUP_BUCKET: "backups",
  BACKUP_ENDPOINT: "https://storage.example.com",
  BACKUP_ACCESS_KEY_ID: "key",
  BACKUP_SECRET_ACCESS_KEY: "secret",
})!;

async function query<T extends pg.QueryResultRow>(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.end();
  }
}

const teams = async (url: string) =>
  (await query<{ name: string }>(url, `SELECT name FROM "RaidTeam" ORDER BY name`)).map((r) => r.name);

const addTeam = (url: string, id: string, name: string) =>
  query(
    url,
    `INSERT INTO "RaidTeam" (id, "guildId", "roleId", name, timezone, "channelId") VALUES ('${id}', 'g', 'role-${id}', '${name}', 'America/Chicago', 'c')`,
  );

/** A bucket in memory: PUTs store, GETs return. */
function fakeBucket() {
  const objects = new Map<string, Uint8Array>();
  const fetchImpl = (async (request: Request) => {
    const key = new URL(request.url).pathname.slice(1);
    if (request.method === "PUT") {
      objects.set(key, new Uint8Array(await request.arrayBuffer()));
      return new Response(null, { status: 200 });
    }
    const body = objects.get(key);
    return body ? new Response(body) : new Response("NoSuchKey", { status: 404 });
  }) as typeof fetch;
  return { objects, fetchImpl };
}

let identity: string;
let recipient: string;
let live: string;
let liveUrl: string;

beforeAll(async () => {
  identity = await generateHybridIdentity();
  recipient = await identityToRecipient(identity);
});

beforeEach(async () => {
  live = `${FILE_DB_PREFIX}restore_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  liveUrl = databaseUrl(live);
  await withServer((server) =>
    server.query(`CREATE DATABASE ${pg.escapeIdentifier(live)} TEMPLATE ${pg.escapeIdentifier(TEMPLATE_DB)}`),
  );
  await addTeam(liveUrl, "t1", "Before Backup");
});

afterEach(async () => {
  await withServer(async (server) => {
    await dropDatabase(server, `${live}_restore`);
    await dropDatabase(server, live);
  });
});

/** Takes a backup of the live database into a fake bucket, encrypted to this test's key. */
async function backUp(key = "prod/daily/tue.dump.age") {
  const bucket = fakeBucket();
  bucket.objects.set(key, await encryptBackup(await dumpDatabase(liveUrl), recipient));
  return bucket;
}

const request = (target: RestoreRequest["target"], key = "prod/daily/tue.dump.age"): RestoreRequest => ({
  target,
  key,
  identity,
});

describe.skipIf(!haveTools)("backups and restores", { timeout: 30_000 }, () => {
  it("uploads backups encrypted, never as a readable dump", async () => {
    const bucket = fakeBucket();
    await runBackup(config, liveUrl, ["prod/daily/tue.dump.age", "prod/monthly/12.dump.age"], bucket.fetchImpl);

    expect([...bucket.objects.keys()]).toEqual(["prod/daily/tue.dump.age", "prod/monthly/12.dump.age"]);
    const stored = bucket.objects.get("prod/daily/tue.dump.age")!;
    expect(new TextDecoder().decode(stored.slice(0, 21))).toBe("age-encryption.org/v1");
    expect(Buffer.from(stored).includes("Before Backup")).toBe(false);
  });

  it("restores into a scratch database beside the live one, which it leaves alone", async () => {
    const bucket = await backUp();
    await addTeam(liveUrl, "t2", "After Backup");

    const note = await runRestore(request("scratch"), config, liveUrl, "dep-1", bucket.fetchImpl);

    expect(note).toMatch(new RegExp(`into the scratch database ${live}_restore \\(rows: .*RaidTeam 1`));
    expect(await teams(scratchDatabaseUrl(liveUrl))).toEqual(["Before Backup"]);
    expect(await teams(liveUrl)).toEqual(["After Backup", "Before Backup"]);
  });

  it("replaces the live database, including tables added since the backup", async () => {
    const bucket = await backUp();
    await addTeam(liveUrl, "t2", "After Backup");
    await query(liveUrl, `CREATE TABLE "AddedLater" (id int)`);

    await runRestore(request("live"), config, liveUrl, "dep-1", bucket.fetchImpl);

    expect(await teams(liveUrl)).toEqual(["Before Backup"]);
    const added = await query<{ t: string | null }>(liveUrl, `SELECT to_regclass('public."AddedLater"')::text AS t`);
    expect(added[0].t).toBeNull();
    // Prisma's migration history comes back too, so migrate deploy carries on from there.
    const migrations = await query(liveUrl, `SELECT migration_name FROM _prisma_migrations`);
    expect(migrations.length).toBeGreaterThan(0);
  });

  it("doesn't restore again when the same deployment restarts", async () => {
    const bucket = await backUp();
    await runRestore(request("live"), config, liveUrl, "dep-1", bucket.fetchImpl);
    await addTeam(liveUrl, "t2", "Written After Restore");

    const note = await runRestore(request("live"), config, liveUrl, "dep-1", bucket.fetchImpl);

    expect(note).toMatch(/^skipped: .*same deployment restarted/);
    expect(await teams(liveUrl)).toEqual(["Before Backup", "Written After Restore"]);
    // A new deployment restoring the same backup does restore it.
    await runRestore(request("live"), config, liveUrl, "dep-2", bucket.fetchImpl);
    expect(await teams(liveUrl)).toEqual(["Before Backup"]);
  });

  it("changes nothing when the key is wrong or the backup doesn't decrypt to a dump", async () => {
    const bucket = await backUp();
    await addTeam(liveUrl, "t2", "After Backup");
    const otherKey = await generateHybridIdentity();

    await expect(
      runRestore({ ...request("live"), identity: otherKey }, config, liveUrl, "dep-1", bucket.fetchImpl),
    ).rejects.toThrow(/right private key/);

    bucket.objects.set("prod/daily/junk.dump.age", await encryptBackup(new TextEncoder().encode("not a dump"), recipient));
    await expect(
      runRestore(request("live", "prod/daily/junk.dump.age"), config, liveUrl, "dep-1", bucket.fetchImpl),
    ).rejects.toThrow(/pg_restore exited/);

    await expect(
      runRestore(request("live", "prod/daily/missing.dump.age"), config, liveUrl, "dep-1", bucket.fetchImpl),
    ).rejects.toThrow(/download of prod\/daily\/missing.dump.age failed: 404/);

    expect(await teams(liveUrl)).toEqual(["After Backup", "Before Backup"]);
  });

  it("round-trips with the real backup key's recipient format", async () => {
    // The committed recipient is a post-quantum one; this test's key is too.
    expect(recipient.startsWith("age1pq1")).toBe(true);
    const dump = await dumpDatabase(liveUrl);
    expect(Buffer.from(await decryptBackup(await encryptBackup(dump, recipient), identity))).toEqual(dump);
  });
});
