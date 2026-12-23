import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { generateHybridIdentity, identityToRecipient } from "age-encryption";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backupConfig, dumpDatabase, encryptBackup } from "../../src/lib/backup.js";
import { grantAppRole } from "@ready-check/core/appRole.js";
import { pgTool, withClient } from "../../src/lib/postgres.js";
import { runRestore } from "../../src/lib/restore.js";
import { FILE_DB_PREFIX, TEMPLATE_DB, databaseUrl, dropDatabase, withServer } from "../../../../test/testDatabase.js";
import {
  AUDIT_TABLES,
  INSUFFICIENT_PRIVILEGE,
  asApp,
  ensureAppRole,
  failsWith,
} from "../../../../packages/core/test/integration/audit/appRole.js";

// C3 task 6, last part: the app user's rights hold after a backup and a live
// restore. Backups use --no-owner --no-acl, so a restored database has no
// grants of its own: they have to come back from the boot step that runs
// after a restore (grant-app-role). Needs Postgres's client tools, like
// backupRestore.test.ts: skipped without them, except in CI.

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

/** What boot does after a restore: grant-app-role's grants, as the owner. */
async function grantAfterRestore(database: string): Promise<void> {
  await withClient(databaseUrl(database), (owner) => grantAppRole(owner));
}

const config = backupConfig({
  BACKUP_BUCKET: "backups",
  BACKUP_ENDPOINT: "https://storage.example.com",
  BACKUP_ACCESS_KEY_ID: "key",
  BACKUP_SECRET_ACCESS_KEY: "secret",
})!;

let live: string;
beforeEach(async () => {
  live = `${FILE_DB_PREFIX}audit_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  await withServer((server) =>
    server.query(`CREATE DATABASE ${pg.escapeIdentifier(live)} TEMPLATE ${pg.escapeIdentifier(TEMPLATE_DB)}`),
  );
  await ensureAppRole(live);
});

afterEach(async () => {
  await withServer(async (server) => {
    await dropDatabase(server, `${live}_restore`);
    await dropDatabase(server, live);
  });
});

describe.skipIf(!haveTools)("the app user after a backup and live restore", { timeout: 30_000 }, () => {
  it("can still add and read audit rows, but never change, delete or truncate them", async () => {
    const id = randomUUID();
    await asApp(`INSERT INTO "AuditLog" (id, actor, action) VALUES ($1, 'SYSTEM', 'before.backup')`, [id], live);

    const identity = await generateHybridIdentity();
    const recipient = await identityToRecipient(identity);
    const key = "prod/daily/tue.dump.age";
    const objects = new Map([[key, await encryptBackup(await dumpDatabase(databaseUrl(live)), recipient)]]);
    const fetchImpl = (async (request: Request) => {
      const body = objects.get(new URL(request.url).pathname.slice(1));
      return body ? new Response(body) : new Response("NoSuchKey", { status: 404 });
    }) as typeof fetch;

    await runRestore(
      { target: "live", key, runId: "201", issuedAt: new Date(), identity },
      config,
      databaseUrl(live),
      fetchImpl,
    );
    await grantAfterRestore(live);

    expect(await asApp(`SELECT action FROM "AuditLog" WHERE id = $1`, [id], live)).toEqual([{ action: "before.backup" }]);
    await asApp(`INSERT INTO "AuditLog" (id, actor, action) VALUES ($1, 'SYSTEM', 'after.restore')`, [randomUUID()], live);
    expect(await failsWith(asApp(`UPDATE "AuditLog" SET action = 'edited'`, [], live))).toBe(INSUFFICIENT_PRIVILEGE);
    for (const table of AUDIT_TABLES) {
      expect(await failsWith(asApp(`DELETE FROM "${table}"`, [], live)), table).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await failsWith(asApp(`TRUNCATE "${table}" CASCADE`, [], live)), table).toBe(INSUFFICIENT_PRIVILEGE);
    }
    // And every other table works again.
    const person = randomUUID();
    await asApp(`INSERT INTO "Person" (id, "discordId", "displayName") VALUES ($1, $2, 'After')`, [person, person], live);
    await asApp(`DELETE FROM "Person" WHERE id = $1`, [person], live);
  });
});
