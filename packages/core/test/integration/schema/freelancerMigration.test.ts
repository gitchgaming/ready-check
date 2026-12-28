// Guild Freelancers (feature 3): migration 2's data move and duplicate-main
// clean-up, run as the owner (the app user may not). The rules they come
// before are dropped first in this file's own database copy, so the rows the
// migration meets on staging can be made, then put back to prove they hold.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makePerson, resetForever } from "../../../../../test/forever.js";
import { ownerSql } from "../../../../../test/testDatabase.js";

const run = async () => {
  const { rows } = await ownerSql("SELECT freelancers_move_to_guild() AS moved, freelancers_cleanup_duplicate_mains() AS cleaned");
  return rows[0] as { moved: number; cleaned: number };
};
const snapshot = async () => ({
  freelancers: await prisma.guildFreelancer.findMany({ orderBy: { id: "asc" } }),
  places: await prisma.teamMember.findMany({ orderBy: { id: "asc" } }),
  roster: await prisma.rosterCharacter.findMany({ orderBy: { id: "asc" } }),
  audit: await prisma.auditLog.count({ where: { action: "freelancers.migrate" } }),
});

beforeEach(async () => {
  await resetForever();
  await ownerSql(`DELETE FROM "AuditText"; DELETE FROM "AuditLog"`);
  await ownerSql(`DROP INDEX IF EXISTS "roster_main_per_guild"; ALTER TABLE "TeamMember" DROP CONSTRAINT IF EXISTS "team_member_not_freelancer"`);
});
afterEach(async () => {
  // Both rules come back, and must hold on what the functions left.
  await ownerSql(`ALTER TABLE "TeamMember" ADD CONSTRAINT "team_member_not_freelancer" CHECK ("endedAt" IS NOT NULL OR "type" <> 'FREE_LANCER')`);
  await ownerSql(`CREATE UNIQUE INDEX "roster_main_per_guild" ON "RosterCharacter"("guildId", "characterId") WHERE ("isMain" AND "endedAt" IS NULL)`);
});

/** A place on a team with its roster rows, written as the data before the migration was. */
async function place(team: { id: string; guildId: string }, personId: string, type: "RAIDER" | "TRIAL" | "FREE_LANCER", mains: string[], alts: string[] = [], addedAt = new Date()) {
  const tm = await prisma.teamMember.create({ data: { teamId: team.id, personId, type, addedById: personId, addedAt } });
  for (const [i, c] of [...mains, ...alts].entries()) {
    await prisma.rosterCharacter.create({
      data: { teamMemberId: tm.id, teamId: team.id, guildId: team.guildId, personId, characterId: c, isMain: i < mains.length, addedAt },
    });
  }
  return tm;
}

describe("on a database with no Forever data (production)", () => {
  it("changes nothing and writes no audit row", async () => {
    expect(await run()).toEqual({ moved: 0, cleaned: 0 });
    expect(await snapshot()).toMatchObject({ freelancers: [], audit: 0 });
  });
});

describe("the data move", () => {
  it("moves Freelancer team places to one guild place, dated from the earliest, ending the places and their roster rows", async () => {
    const guild = await makeGuild();
    const [main, alt] = [await makeForeverTeam(guild, { name: "Main Raid" }), await makeForeverTeam(guild, { name: "Alt Raid" })];
    const p = await makePerson();
    await makeGuildMember(guild, p);
    const c = await makeCharacter(p);
    const early = new Date("2026-11-01T00:00:00Z");
    await place(main, p.id, "FREE_LANCER", [c.id], [], early);
    await place(alt, p.id, "FREE_LANCER", [c.id], [], new Date("2026-12-01T00:00:00Z"));
    expect((await run()).moved).toBe(1);
    const [row] = await prisma.guildFreelancer.findMany();
    expect(row).toMatchObject({ guildId: guild.id, personId: p.id, addedById: null, endedAt: null, addedAt: early });
    expect(await prisma.teamMember.count({ where: { endedAt: null } })).toBe(0);
    expect(await prisma.teamMember.count({ where: { endReason: "NOW_GUILD_FREELANCER" } })).toBe(2);
    expect(await prisma.rosterCharacter.count({ where: { endedAt: null } })).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { action: "freelancers.migrate" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor: "SYSTEM", actorPersonId: null, subjectIds: [p.id] });
  });

  it("moves someone approved as Freelancer who never had a team place, dated from the decision; not someone made a Raider since", async () => {
    const guild = await makeGuild();
    const team = await makeForeverTeam(guild);
    const [never, later] = [await makePerson(), await makePerson()];
    const decidedAt = new Date("2026-12-10T00:00:00Z");
    await makeGuildMember(guild, never, { decidedType: "FREE_LANCER", decidedAt });
    await makeGuildMember(guild, later, { decidedType: "FREE_LANCER", decidedAt });
    await place(team, later.id, "RAIDER", [(await makeCharacter(later)).id]);
    expect((await run()).moved).toBe(1);
    expect(await prisma.guildFreelancer.findMany()).toEqual([expect.objectContaining({ personId: never.id, addedAt: decidedAt, addedById: null })]);
  });

  it("ends a Freelancer place of someone no longer approved, with no guild place", async () => {
    const guild = await makeGuild();
    const team = await makeForeverTeam(guild);
    const p = await makePerson();
    await makeGuildMember(guild, p, { status: "LEFT" });
    await place(team, p.id, "FREE_LANCER", [(await makeCharacter(p)).id]);
    expect((await run()).moved).toBe(0);
    expect(await prisma.guildFreelancer.count()).toBe(0);
    expect(await prisma.teamMember.count({ where: { endedAt: null } })).toBe(0);
  });
});

describe("the duplicate-main clean-up", () => {
  it("keeps the oldest place's main, switches the next to a free character (an alt row becomes the main), and ends one with none free", async () => {
    const guild = await makeGuild();
    const teams = [await makeForeverTeam(guild, { name: "One" }), await makeForeverTeam(guild, { name: "Two" }), await makeForeverTeam(guild, { name: "Three" })];
    const p = await makePerson();
    await makeGuildMember(guild, p);
    const grim = await makeCharacter(p, { firstName: "Grim", lastName: "Stormborn", createdAt: new Date("2026-01-01") });
    const heal = await makeCharacter(p, { firstName: "Heal", lastName: "Stormborn", createdAt: new Date("2026-02-01") });
    const day = (d: number) => new Date(Date.UTC(2026, 10, d));
    const first = await place(teams[0]!, p.id, "RAIDER", [grim.id], [], day(1));
    const second = await place(teams[1]!, p.id, "RAIDER", [grim.id], [heal.id], day(2));
    const third = await place(teams[2]!, p.id, "TRIAL", [grim.id], [], day(3));
    expect((await run()).cleaned).toBe(2);

    const mainOf = async (id: string) => (await prisma.rosterCharacter.findFirst({ where: { teamMemberId: id, isMain: true, endedAt: null } }))?.characterId;
    expect(await mainOf(first.id)).toBe(grim.id);
    expect(await mainOf(second.id)).toBe(heal.id);
    // The old main stays on as an alt.
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: second.id, characterId: grim.id, isMain: false, endedAt: null } })).toBe(1);
    expect(await prisma.teamMember.findUniqueOrThrow({ where: { id: third.id } })).toMatchObject({ endReason: "MAIN_ON_OTHER_TEAM" });
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: third.id, endedAt: null } })).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { action: "freelancers.migrate" } });
    expect(audit.map((a) => a.reasonCode).sort()).toEqual(["main.switched", "place.ended"]);
    for (const a of audit) expect(a).toMatchObject({ actor: "SYSTEM", actorPersonId: null });
    expect(JSON.stringify(audit)).not.toMatch(/Grim|Heal|Stormborn/);
  });

  it("is a no-op the second time, and leaves mains in other guilds alone", async () => {
    const [guild, other] = [await makeGuild(), await makeGuild({ serverId: "222222222222222222" })];
    const [a, b, far] = [await makeForeverTeam(guild, { name: "A" }), await makeForeverTeam(guild, { name: "B" }), await makeForeverTeam(other, { name: "Far" })];
    const p = await makePerson();
    await makeGuildMember(guild, p);
    await makeGuildMember(other, p);
    const c = await makeCharacter(p);
    await makeCharacter(p, { firstName: "Other", lastName: "One", createdAt: new Date(Date.now() + 1000) });
    await place(a, p.id, "RAIDER", [c.id], [], new Date("2026-11-01"));
    await place(b, p.id, "FREE_LANCER", [c.id], [], new Date("2026-11-02"));
    await place(far, p.id, "RAIDER", [c.id]);
    const once = await run();
    expect(once).toEqual({ moved: 1, cleaned: 0 });
    const after = await snapshot();
    expect(await run()).toEqual({ moved: 0, cleaned: 0 });
    expect(await snapshot()).toEqual(after);
    expect(await prisma.rosterCharacter.count({ where: { characterId: c.id, isMain: true, endedAt: null } })).toBe(2);
  });
});
