// QA for guild-wide Freelancers, written from the contract before the build.
// Goes in packages/core/test/integration/schema/. The database's own rules,
// written past core with raw SQL, so they hold whatever code runs.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../../test/forever.js";

const fails = (p: Promise<unknown>, name: RegExp) => expect(p).rejects.toThrow(name);

beforeEach(resetForever);

async function world() {
  const guild = await makeGuild({ serverId: "111111111111111111", name: "Ascend" });
  const other = await makeGuild({ serverId: "222222222222222222", name: "Elsewhere" });
  const officer = await makePerson({ discordId: "900000000000000001" });
  const thrall = await makePerson({ discordId: "900000000000000003" });
  await makeGuildMember(guild, thrall);
  await makeGuildMember(other, thrall);
  const main = await makeForeverTeam(guild, { name: "Main Raid" });
  const alt = await makeForeverTeam(guild, { name: "Alt Raid" });
  const far = await makeForeverTeam(other, { name: "Far Raid" });
  const grim = await makeCharacter(thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
  const heal = await makeCharacter(thrall, { firstName: "Healbot", lastName: "Stormborn" });
  return { guild, other, officer, thrall, main, alt, far, grim, heal };
}

/** A roster row as the database takes it, with the new guildId. */
const rosterRow = (w: Awaited<ReturnType<typeof world>>, place: { id: string; teamId: string }, characterId: string, guildId: string, isMain = true) =>
  prisma.$executeRaw`INSERT INTO "RosterCharacter" ("id","teamMemberId","teamId","personId","characterId","isMain","guildId")
    VALUES (gen_random_uuid(), ${place.id}::uuid, ${place.teamId}::uuid, ${w.thrall.id}::uuid, ${characterId}::uuid, ${isMain}, ${guildId}::uuid)`;

describe("team_member_not_freelancer", () => {
  it("refuses an active FREE_LANCER team place, inserted or changed to", async () => {
    const w = await world();
    await fails(makeTeamMember(w.main, w.thrall, w.officer, { type: "FREE_LANCER" }), /team_member_not_freelancer/);
    const place = await makeTeamMember(w.main, w.thrall, w.officer);
    await fails(prisma.$executeRaw`UPDATE "TeamMember" SET "type" = 'FREE_LANCER' WHERE "id" = ${place.id}::uuid`, /team_member_not_freelancer/);
  });

  it("keeps ended FREE_LANCER places as history, and refuses bringing one back", async () => {
    const w = await world();
    const ended = await makeTeamMember(w.main, w.thrall, w.officer, { type: "FREE_LANCER", endedAt: new Date(), endReason: "NOW_GUILD_FREELANCER" as never });
    await fails(prisma.$executeRaw`UPDATE "TeamMember" SET "endedAt" = NULL, "endReason" = NULL WHERE "id" = ${ended.id}::uuid`, /team_member_not_freelancer/);
  });
});

describe("roster_main_per_guild", () => {
  it("refuses one character as the active main on two teams of a guild", async () => {
    const w = await world();
    const a = await makeTeamMember(w.main, w.thrall, w.officer);
    const b = await makeTeamMember(w.alt, w.thrall, w.officer);
    await rosterRow(w, a, w.grim.id, w.guild.id);
    await fails(rosterRow(w, b, w.grim.id, w.guild.id), /roster_main_per_guild/);
  });

  it("allows it as an alt on the other team, as a main once that main ends, and as a main in another guild", async () => {
    const w = await world();
    const a = await makeTeamMember(w.main, w.thrall, w.officer);
    const b = await makeTeamMember(w.alt, w.thrall, w.officer);
    const c = await makeTeamMember(w.far, w.thrall, w.officer);
    await rosterRow(w, a, w.grim.id, w.guild.id);
    await rosterRow(w, b, w.heal.id, w.guild.id);
    await expect(rosterRow(w, b, w.grim.id, w.guild.id, false)).resolves.toBe(1);
    await expect(rosterRow(w, c, w.grim.id, w.other.id)).resolves.toBe(1);
    await prisma.$executeRaw`UPDATE "RosterCharacter" SET "endedAt" = now() WHERE "teamMemberId" = ${a.id}::uuid`;
    await prisma.$executeRaw`UPDATE "RosterCharacter" SET "isMain" = false WHERE "teamMemberId" = ${b.id}::uuid AND "characterId" = ${w.heal.id}::uuid`;
    await expect(prisma.$executeRaw`UPDATE "RosterCharacter" SET "isMain" = true WHERE "teamMemberId" = ${b.id}::uuid AND "characterId" = ${w.grim.id}::uuid`).resolves.toBe(1);
  });
});

describe("RosterCharacter.guildId", () => {
  it("must be its team's guild, and can't be null", async () => {
    const w = await world();
    const a = await makeTeamMember(w.main, w.thrall, w.officer);
    await fails(rosterRow(w, a, w.grim.id, w.other.id), /foreign key|violates/);
    await fails(prisma.$executeRaw`INSERT INTO "RosterCharacter" ("id","teamMemberId","teamId","personId","characterId","isMain") VALUES (gen_random_uuid(), ${a.id}::uuid, ${a.teamId}::uuid, ${w.thrall.id}::uuid, ${w.grim.id}::uuid, true)`, /null/);
  });

  it("the factory fills it from the team", async () => {
    const w = await world();
    const a = await makeTeamMember(w.main, w.thrall, w.officer);
    const row = await makeRosterCharacter(a, w.grim);
    expect((row as unknown as { guildId: string }).guildId).toBe(w.guild.id);
  });
});
