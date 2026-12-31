// The plan's switches: off when missing, and while off core refuses
// a second guild in a server, a second live team and alts.
// Existing ones keep working.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { FeatureOff, readFeatures, setFeatures } from "@ready-check/core/features.js";
import { featureLines } from "@ready-check/core/featureChecks.js";
import { approveRequest, decisionRefusal, requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { addToTeam, createTeam, LastTeam, removeTeam, restoreTeam, setRosterCharacters } from "@ready-check/core/teams.js";
import { createCharacter } from "@ready-check/core/characters.js";
import { createGuild } from "@ready-check/core/guilds.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeDirectory } from "./access/directory.js";

const SERVER = "111111111111111111";
let directory: FakeDirectory;
let guild: Guild;
let p: Record<"owner" | "officer" | "thrall" | "maelis", Person>;
const as = (person: Person): Actor => ({ kind: "person", person });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  p = {} as typeof p;
  for (const [i, k] of (["owner", "officer", "thrall", "maelis"] as const).entries()) {
    p[k] = await makePerson({ discordId: `9200000000000000${10 + i}`, displayName: k });
  }
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  await makeGuildRole(guild, p.owner, { roleId: "502", level: "OFFICER" });
  for (const k of ["officer", "thrall"] as const) await makeGuildMember(guild, p[k]);
  directory = new FakeDirectory()
    .join(SERVER, p.owner.discordId)
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.officer.discordId, ["502"])
    .join(SERVER, p.thrall.discordId)
    .join(SERVER, p.maelis.discordId);
  await makeCharacter(p.maelis, { firstName: "Maelis", lastName: "Hopeful" });
  setFeatures({ multipleGuilds: false, multipleTeams: false, alts: false });
});

afterEach(() => setFeatures());

describe("reading the switches", () => {
  it("is off when a variable is missing or unreadable, and on for 1 or true", () => {
    expect(readFeatures({})).toEqual({ multipleGuilds: false, multipleTeams: false, alts: false, raidersOnSite: false });
    expect(readFeatures({ FEATURE_MULTIPLE_GUILDS: "0", FEATURE_MULTIPLE_TEAMS: "", FEATURE_ALTS: "no" })).toEqual({ multipleGuilds: false, multipleTeams: false, alts: false, raidersOnSite: false });
    expect(readFeatures({ FEATURE_MULTIPLE_GUILDS: "TRUE", FEATURE_MULTIPLE_TEAMS: "true", FEATURE_ALTS: "1" })).toEqual({ multipleGuilds: true, multipleTeams: true, alts: true, raidersOnSite: false });
    // Raiders on the site: on only where asked, and never in production.
    expect(readFeatures({ FEATURE_RAIDERS_ON_SITE: "1" }).raidersOnSite).toBe(true);
    expect(readFeatures({ FEATURE_RAIDERS_ON_SITE: "1", RAILWAY_ENVIRONMENT_NAME: "production" }).raidersOnSite).toBe(false);
  });
});

describe("Freelancers have no switch", () => {
  it("anyone can ask to join as one, and be approved as one, with every switch off", async () => {
    const row = await requestToJoin(directory, as(p.maelis), { guildId: guild.id, fromServerId: SERVER, commitment: "WHEN_FREE" });
    await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "FREE_LANCER" });
    expect(await prisma.guildMember.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "APPROVED", decidedType: "FREE_LANCER" });
    expect(await prisma.teamMember.count()).toBe(0);
  });
});

describe("several teams off", () => {
  it("lets a guild make its first team, refuses a second, and a restore while another is live", async () => {
    const first = await createTeam(directory, as(p.officer), { guildId: guild.id, name: "Main Raid" });
    await expect(createTeam(directory, as(p.officer), { guildId: guild.id, name: "Alt Raid" })).rejects.toBeInstanceOf(FeatureOff);
    // The one team can't be removed: officers rename it instead.
    await expect(removeTeam(directory, as(p.officer), first.id)).rejects.toBeInstanceOf(LastTeam);
    // A guild that had two before the switch: removing one leaves one, and bringing it back would make two.
    setFeatures({ multipleTeams: true });
    await createTeam(directory, as(p.officer), { guildId: guild.id, name: "Alt Raid" });
    setFeatures({ multipleTeams: false });
    await removeTeam(directory, as(p.officer), first.id);
    await expect(restoreTeam(directory, as(p.officer), first.id)).rejects.toBeInstanceOf(FeatureOff);
    expect(await prisma.team.count({ where: { guildId: guild.id, removedAt: null } })).toBe(1);
  });

  it("restoring a team while someone is approved onto it never deadlocks", async () => {
    for (const [i, first] of ["Ana", "Bex", "Cyn", "Dov", "Eri"].entries()) {
      const g = guild;
      const person = await makePerson({ discordId: `93000000000000000${i}`, displayName: first });
      directory.join(SERVER, person.discordId);
      await makeCharacter(person, { firstName: first, lastName: "Racer" });
      setFeatures({ multipleTeams: true });
      const team = await createTeam(directory, as(p.officer), { guildId: g.id, name: `Raid ${first}` });
      await requestToJoin(directory, as(person), { guildId: g.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
      await removeTeam(directory, as(p.officer), team.id);
      setFeatures({ multipleTeams: false });
      const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: person.id } });
      const [restore, approve] = await Promise.allSettled([
        restoreTeam(directory, as(p.officer), team.id),
        approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "TRIAL", teamId: team.id } as never),
      ]);
      expect(restore.status).toBe("fulfilled");
      // Approve either waited for the restore and placed them, or came first and found the team removed.
      if (approve.status === "rejected") expect((await decisionRefusal(approve.reason))?.code).toBe("team_removed");
      setFeatures({ multipleTeams: true });
      await removeTeam(directory, as(p.officer), team.id);
    }
  });

  it("two racing creates make one team", async () => {
    const results = await Promise.allSettled(["Main Raid", "Alt Raid", "Third Raid"].map((name) => createTeam(directory, as(p.officer), { guildId: guild.id, name })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof FeatureOff)).toBe(true);
    expect(await prisma.team.count({ where: { guildId: guild.id } })).toBe(1);
  });

  it("with the switch on, a second team is fine", async () => {
    setFeatures({ multipleTeams: true });
    await createTeam(directory, as(p.officer), { guildId: guild.id, name: "Main Raid" });
    await createTeam(directory, as(p.officer), { guildId: guild.id, name: "Alt Raid" });
  });
});

describe("the guild's one team (several teams off)", () => {
  it("doesn't come with the guild (the Team step names it), and approving a Raider or Trial puts them straight onto it", async () => {
    const OTHER = "444444444444444444";
    directory.join(OTHER, p.owner.discordId).setOwner(OTHER, p.owner.discordId);
    const made = await createGuild(directory, as(p.owner), { serverId: OTHER, name: "Valor", timezone: "UTC" }, { allowedServerIds: [OTHER] });
    expect(await prisma.team.count({ where: { guildId: made.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "team.create", guildId: made.id } })).toBe(0);

    const team = await createTeam(directory, as(p.officer), { guildId: guild.id, name: "Main Raid" });
    await requestToJoin(directory, as(p.maelis), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: p.maelis.id } });
    await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "TRIAL" } as never);
    expect((await prisma.teamMember.findFirstOrThrow({ where: { personId: p.maelis.id } })).teamId).toBe(team.id);
  });

});

describe("several guilds off", () => {
  const OTHER = "333333333333333333";
  it("refuses a second guild in a server, racing creates make one, and another server may have its own", async () => {
    const options = { allowedServerIds: [SERVER, OTHER] };
    directory.join(OTHER, p.owner.discordId).setOwner(OTHER, p.owner.discordId);
    await expect(createGuild(directory, as(p.owner), { serverId: SERVER, name: "Valor", timezone: "UTC" }, options)).rejects.toBeInstanceOf(FeatureOff);
    const results = await Promise.allSettled(["Valor", "Honor"].map((name) => createGuild(directory, as(p.owner), { serverId: OTHER, name, timezone: "UTC" }, options)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.guild.count({ where: { serverId: OTHER } })).toBe(1);
  });
});

describe("alts off", () => {
  it("refuses a second live character, adding with an alt, and an alt on a roster; approving places the main alone", async () => {
    // Maelis already has one character; asking with it works, a second is refused.
    await expect(createCharacter(directory, as(p.maelis), { personId: p.maelis.id, firstName: "Shadra", lastName: "Hopeful", wowClass: "PRIEST", main: "Shadow" })).rejects.toBeInstanceOf(FeatureOff);
    // Someone with alts from before (staging's test people) is approved with their main alone.
    await makeCharacter(p.maelis, { firstName: "Brena", lastName: "Hopeful", createdAt: new Date(Date.now() + 1000) } as never);
    setFeatures({ multipleTeams: true });
    const team = await createTeam(directory, as(p.officer), { guildId: guild.id, name: "Main Raid" });
    await requestToJoin(directory, as(p.maelis), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: p.maelis.id } });
    await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "RAIDER", teamId: team.id } as never);
    const rows = await prisma.rosterCharacter.findMany({ where: { personId: p.maelis.id, endedAt: null }, include: { character: true } });
    expect(rows.map((r) => [r.character.firstName, r.isMain])).toEqual([["Maelis", true]]);
    const place = await prisma.teamMember.findFirstOrThrow({ where: { personId: p.maelis.id } });
    const both = (await prisma.character.findMany({ where: { personId: p.maelis.id } })).map((c) => c.id);
    await expect(setRosterCharacters(directory, as(p.officer), place.id, { characterIds: both, mainId: rows[0]!.characterId })).rejects.toBeInstanceOf(FeatureOff);
    const alt = await createTeam(directory, as(p.officer), { guildId: guild.id, name: "Alt Raid" });
    await expect(addToTeam(directory, as(p.officer), { teamId: alt.id, personId: p.maelis.id, type: "RAIDER", characterIds: both, mainId: both[1] })).rejects.toBeInstanceOf(FeatureOff);
    // With no characters named, Add uses their oldest free character alone.
    await addToTeam(directory, as(p.officer), { teamId: alt.id, personId: p.maelis.id, type: "RAIDER" });
  });
});

describe("boot's lines", () => {
  it("say which switches are on, and warn (without stopping) when one is off over data that has it", async () => {
    expect((await featureLines()).warnings).toEqual([]);
    await makeForeverTeam(guild, { name: "Main Raid" });
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await makeGuild({ serverId: SERVER, name: "Valor" });
    const lines = await featureLines();
    expect(lines.info).toBe("Switches: several guilds off, several teams off, alts off.");
    expect(lines.warnings).toHaveLength(2);
    expect(lines.warnings[0]).toContain("FEATURE_MULTIPLE_GUILDS is off, but 1 server");
    setFeatures({ multipleGuilds: true, multipleTeams: true, alts: true });
    expect((await featureLines()).warnings).toEqual([]);
  });
});
