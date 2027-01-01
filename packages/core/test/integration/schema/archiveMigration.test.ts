// The Archive: 20270115000100_archive_removed_members on rows as removal left
// them before it (LEFT, names freed). Approved people an officer removed go
// into the Archive with their free names claimed again; anyone else stays.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { makeCharacter, makeGuild, makeGuildMember, makePerson, resetForever } from "../../../../../test/forever.js";
import { ownerSql } from "../../../../../test/testDatabase.js";

const SQL = readFileSync(new URL("../../../prisma/migrations/20270115000100_archive_removed_members/migration.sql", import.meta.url), "utf8");
// The next migration then fills in the Archive's own record, and adds its rule,
// which the rows as this one leaves them would break: run it as the two run in order.
const LATER = readFileSync(new URL("../../../prisma/migrations/20270115000200_archive_history/migration.sql", import.meta.url), "utf8");
const BACKFILL = LATER.match(/UPDATE "GuildMember"[^;]*;/)![0];
const RULE = LATER.match(/ALTER TABLE "GuildMember" ADD CONSTRAINT "guild_member_archived"[\s\S]*?\n\);/)![0];

describe("people removed before the Archive go into it", () => {
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    await resetForever();
    const guild = await makeGuild();
    ids.guild = guild.id;
    const officer = await makePerson({ displayName: "officer" });
    const member = async (key: string, over: Parameters<typeof makeGuildMember>[2], person = {}) => {
      const p = await makePerson({ displayName: key, ...person });
      const m = await makeGuildMember(guild, p, over);
      ids[key] = m.id;
      ids[`${key}-person`] = p.id;
      return p;
    };
    const removed = { status: "LEFT" as const, removedById: officer.id, leftAt: new Date(), decidedType: "RAIDER" as const, decidedAt: new Date() };
    const archived = await member("removed", removed);
    const c = await makeCharacter(archived, { firstName: "Kept", lastName: "Name" });
    ids.kept = c.id;
    const clash = await member("clash", removed);
    const taken = await makeCharacter(clash, { firstName: "Taken", lastName: "Name" });
    ids.taken = taken.id;
    // Someone else took the name while it was free.
    const other = await member("other", {});
    const copy = await makeCharacter(other, { firstName: "Taken", lastName: "Name" });
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: copy.id, nameKey: copy.nameKey } });
    await member("waiting", { status: "LEFT", removedById: officer.id, leftAt: new Date(), decidedType: null });
    await member("left", { status: "LEFT", removedById: null, leftAt: new Date(), decidedType: "RAIDER" });
    await member("forgotten", removed, { forgottenAt: new Date() });
    await ownerSql(`ALTER TABLE "GuildMember" DROP CONSTRAINT "guild_member_archived";\n${SQL}\n${BACKFILL}\n${RULE}`);
  });

  const status = async (key: string) => (await prisma.guildMember.findUniqueOrThrow({ where: { id: ids[key]! } })).status;

  it("archives approved people an officer removed, forgotten ones too", async () => {
    expect(await status("removed")).toBe("ARCHIVED");
    expect(await status("clash")).toBe("ARCHIVED");
    expect(await status("forgotten")).toBe("ARCHIVED");
  });

  it("records when and by whom, from the removal", async () => {
    const row = await prisma.guildMember.findUniqueOrThrow({ where: { id: ids.removed! } });
    expect(row.archivedAt).toEqual(row.leftAt);
    expect(row.archivedById).toBe(row.removedById);
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: ids.waiting! } })).archivedAt).toBeNull();
  });

  it("leaves a removed waiting request and someone who left LEFT", async () => {
    expect(await status("waiting")).toBe("LEFT");
    expect(await status("left")).toBe("LEFT");
  });

  it("claims their names again where nobody has taken them", async () => {
    expect(await prisma.characterNameClaim.count({ where: { guildId: ids.guild!, characterId: ids.kept! } })).toBe(1);
    expect(await prisma.characterNameClaim.count({ where: { guildId: ids.guild!, characterId: ids.taken! } })).toBe(0);
  });

  it("runs again without changing anything more", async () => {
    const before = await prisma.characterNameClaim.count();
    await ownerSql(`ALTER TABLE "GuildMember" DROP CONSTRAINT "guild_member_archived";\n${SQL}\n${BACKFILL}\n${RULE}`);
    expect(await prisma.characterNameClaim.count()).toBe(before);
  });
});
