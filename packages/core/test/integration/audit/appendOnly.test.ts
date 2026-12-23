import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  APP_ROLE,
  AUDIT_TABLES,
  INSUFFICIENT_PRIVILEGE,
  asApp,
  asOwner,
  ensureAppRole,
  failsWith,
} from "./appRole.js";

// C3 task 6: as the app user, audit rows can be added and read but never
// changed, deleted or truncated, nor can a trigger or foreign key be added to
// their tables; every other table is fully usable. The backup and restore
// round trip is in apps/bot/test/integration/auditRoundTrip.test.ts, since
// core's tests never import the bot.

async function addAuditRow() {
  const id = randomUUID();
  await asApp(`INSERT INTO "AuditLog" (id, actor, action) VALUES ($1, 'SYSTEM', 'test.action')`, [id]);
  const textId = randomUUID();
  await asApp(`INSERT INTO "AuditText" (id, "auditLogId", kind, text) VALUES ($1, $2, 'reason', 'Swapped for the fight.')`, [
    textId,
    id,
  ]);
  return { id, textId };
}

let row: { id: string; textId: string };
beforeAll(async () => {
  await ensureAppRole();
  row = await addAuditRow();
});

describe("the app user", () => {
  it("is who these tests connect as", async () => {
    expect(await asApp(`SELECT current_user AS who`)).toEqual([{ who: APP_ROLE }]);
  });

  it("has no powers beyond its grants", async () => {
    const [role] = await asOwner<Record<string, boolean>>(
      `SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication FROM pg_roles WHERE rolname = $1`,
      [APP_ROLE],
    );
    expect(role).toEqual({ rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false, rolreplication: false });
    const owned = await asOwner(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = $1`, [APP_ROLE]);
    expect(owned).toEqual([]);
    // Nor can it give itself more: it isn't a member of the owner's role.
    const memberships = await asOwner(
      `SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE u.rolname = $1`,
      [APP_ROLE],
    );
    expect(memberships).toEqual([]);
  });
});

describe("audit rows, as the app user", () => {
  it("can be added and read", async () => {
    const added = await addAuditRow();
    const rows = await asApp(`SELECT action FROM "AuditLog" WHERE id = $1`, [added.id]);
    expect(rows).toEqual([{ action: "test.action" }]);
    const texts = await asApp(`SELECT text FROM "AuditText" WHERE "auditLogId" = $1`, [added.id]);
    expect(texts).toEqual([{ text: "Swapped for the fight." }]);
  });

  it("can't be changed", async () => {
    expect(await failsWith(asApp(`UPDATE "AuditLog" SET action = 'edited' WHERE id = $1`, [row.id]))).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await failsWith(asApp(`UPDATE "AuditText" SET text = 'edited' WHERE id = $1`, [row.textId]))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it("can't be locked for a change either", async () => {
    expect(await failsWith(asApp(`SELECT id FROM "AuditLog" WHERE id = $1 FOR UPDATE`, [row.id]))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it.each(AUDIT_TABLES)("can't be deleted from %s", async (table) => {
    expect(await failsWith(asApp(`DELETE FROM "${table}"`))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it.each(AUDIT_TABLES)("can't be truncated from %s", async (table) => {
    expect(await failsWith(asApp(`TRUNCATE "${table}" CASCADE`))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it.each(AUDIT_TABLES)("%s can't get a trigger", async (table) => {
    const trigger = `CREATE TRIGGER sneaky BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()`;
    expect(await failsWith(asApp(trigger))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it.each(AUDIT_TABLES)("%s can't be pointed at by a foreign key", async (table) => {
    const [{ references }] = await asOwner<{ references: boolean }>(
      `SELECT has_table_privilege($1, $2, 'REFERENCES') AS references`,
      [APP_ROLE, `"${table}"`],
    );
    expect(references).toBe(false);
    expect(
      await failsWith(asApp(`ALTER TABLE "Person" ADD CONSTRAINT sneaky FOREIGN KEY (id) REFERENCES "${table}" (id)`)),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it.each(AUDIT_TABLES)("%s can't be altered or dropped", async (table) => {
    expect(await failsWith(asApp(`ALTER TABLE "${table}" DISABLE TRIGGER ALL`))).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await failsWith(asApp(`DROP TABLE "${table}" CASCADE`))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it("are all still there afterwards, unchanged", async () => {
    expect(await asApp(`SELECT action FROM "AuditLog" WHERE id = $1`, [row.id])).toEqual([{ action: "test.action" }]);
    expect(await asApp(`SELECT text FROM "AuditText" WHERE id = $1`, [row.textId])).toEqual([{ text: "Swapped for the fight." }]);
  });

  it("can still be removed by the owner (so the refusals above are the grants, not something else)", async () => {
    const extra = await addAuditRow();
    await asOwner(`DELETE FROM "AuditText" WHERE "auditLogId" = $1`, [extra.id]);
    await asOwner(`DELETE FROM "AuditLog" WHERE id = $1`, [extra.id]);
    expect(await asApp(`SELECT id FROM "AuditLog" WHERE id = $1`, [extra.id])).toEqual([]);
  });
});

describe("every other table, as the app user", () => {
  async function otherTables() {
    const rows = await asOwner<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );
    return rows.map((r) => r.tablename).filter((t) => !(AUDIT_TABLES as readonly string[]).includes(t) && t !== "_prisma_migrations");
  }

  it("covers today's and the Forever tables, read from the catalog so a new table is covered too", async () => {
    const tables = await otherTables();
    expect(tables).toEqual(expect.arrayContaining(["Person", "Guild", "TeamMember", "RosterCharacter", "RaidTeam", "Attendance"]));
  });

  it("can be read, added to, changed and deleted from", async () => {
    for (const table of await otherTables()) {
      const [rights] = await asOwner<Record<string, boolean>>(
        `SELECT has_table_privilege($1, $2, 'SELECT') AS select, has_table_privilege($1, $2, 'INSERT') AS insert,
                has_table_privilege($1, $2, 'UPDATE') AS update, has_table_privilege($1, $2, 'DELETE') AS delete`,
        [APP_ROLE, `"${table}"`],
      );
      expect(rights, table).toEqual({ select: true, insert: true, update: true, delete: true });
    }
  });

  it("really takes a write, change and delete", async () => {
    const id = randomUUID();
    await asApp(`INSERT INTO "Person" (id, "discordId", "displayName") VALUES ($1, $2, 'Thrallgrim')`, [id, `app-${id}`]);
    await asApp(`UPDATE "Person" SET "displayName" = 'Healbot' WHERE id = $1`, [id]);
    expect(await asApp(`SELECT "displayName" FROM "Person" WHERE id = $1`, [id])).toEqual([{ displayName: "Healbot" }]);
    await asApp(`DELETE FROM "Person" WHERE id = $1`, [id]);
    expect(await asApp(`SELECT id FROM "Person" WHERE id = $1`, [id])).toEqual([]);
  });

  it("can use every sequence", async () => {
    const sequences = await asOwner<{ name: string }>(
      `SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'public'`,
    );
    for (const { name } of sequences) {
      const [{ usage }] = await asOwner<{ usage: boolean }>(`SELECT has_sequence_privilege($1, $2, 'USAGE') AS usage`, [
        APP_ROLE,
        `"${name}"`,
      ]);
      expect(usage, name).toBe(true);
    }
  });

  it("can't change the migration history", async () => {
    expect(await failsWith(asApp(`DELETE FROM "_prisma_migrations"`))).toBe(INSUFFICIENT_PRIVILEGE);
  });
});
