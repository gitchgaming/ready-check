// QA for PR 92 with every switch off: a brand-new guild with its one team,
// from creating it to a raider on its roster, and the edges the build's
// features.test.ts leaves out. Goes in packages/core/test/integration/.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { FeatureOff, readFeatures, setFeatures } from "@ready-check/core/features.js";
import { featureLines } from "@ready-check/core/featureChecks.js";
import { approveRequest, decisionRefusal, requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { addFreelancer, endFreelancer, restoreFreelancer } from "@ready-check/core/freelancers.js";
import { addToTeam, createTeam, getRoster, LastTeam, listTeams, removeTeam, restoreTeam, setRosterCharacters } from "@ready-check/core/teams.js";
import { updateGuildSettings } from "@ready-check/core/guilds.js";
import { createCharacter } from "@ready-check/core/characters.js";
import { createGuild } from "@ready-check/core/guilds.js";
import { placeRefusal } from "@ready-check/core/places.js";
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
  setFeatures({ freelancers: false, multipleGuilds: false, multipleTeams: false, alts: false });
});

afterEach(() => setFeatures());


const NEW_SERVER = "333333333333333333";
/** A brand-new guild made through setup with every switch off, its officer mapped and its one team named on the Team step. */
async function brandNew() {
  directory.join(NEW_SERVER, p.owner.discordId).setOwner(NEW_SERVER, p.owner.discordId).join(NEW_SERVER, p.officer.discordId, ["702"]).join(NEW_SERVER, p.maelis.discordId);
  const g = await createGuild(directory, as(p.owner), { serverId: NEW_SERVER, name: "Fresh Start", timezone: "Europe/London" }, { allowedServerIds: [NEW_SERVER] });
  await makeGuildRole(g, p.owner, { roleId: "702", level: "OFFICER" });
  await makeGuildMember(g, p.officer);
  // The guild comes with no team: the wizard's Team step names it (owner, 2026-12-30).
  expect(await prisma.team.count({ where: { guildId: g.id } })).toBe(0);
  await createTeam(directory, as(p.officer), { guildId: g.id, name: "Fresh Start" } as never);
  return g;
}
const teamsOf = (g: Guild) => prisma.team.findMany({ where: { guildId: g.id, removedAt: null } });

describe("QA: a brand-new guild, every switch off", () => {
  it("setup makes exactly one team, the one the Team step names, audited", async () => {
    const g = await brandNew();
    const t = await teamsOf(g);
    expect(t.map((x) => x.name)).toEqual(["Fresh Start"]);
    expect(await prisma.auditLog.count({ where: { action: "team.create", guildId: g.id } })).toBe(1);
  });

  it("ask as a Raider, approve as Trial with no team named: on the one team, main alone, on its roster", async () => {
    const g = await brandNew();
    await makeCharacter(p.maelis, { firstName: "Maelalt", lastName: "Hopeful", createdAt: new Date(Date.now() + 1000) } as never);
    const r = await requestToJoin(directory, as(p.maelis), { guildId: g.id, fromServerId: NEW_SERVER, commitment: "EVERY_RAID" });
    await approveRequest(directory, as(p.officer), { memberId: r.id, requestedAt: r.requestedAt, type: "TRIAL" });
    const [team] = await teamsOf(g);
    const place = await prisma.teamMember.findFirstOrThrow({ where: { personId: p.maelis.id, teamId: team!.id, endedAt: null } });
    expect(place.type).toBe("TRIAL");
    const roster = await prisma.rosterCharacter.findMany({ where: { teamMemberId: place.id, endedAt: null } });
    expect(roster).toHaveLength(1);
    expect(roster[0]!.isMain).toBe(true);
    expect(JSON.stringify(await getRoster(directory, as(p.officer), team!.id))).toContain(p.maelis.id);
    const list: any[] = (await listTeams(directory, as(p.officer), g.id)) as never;
    expect(list).toHaveLength(1);
  });

  it("auto-approve puts them on the one team too, as approving does", async () => {
    // BLOCKER if it fails: auto-approve leaves a Trial on no team, so on no roster, with no Decide later to explain it.
    const g = await brandNew();
    await prisma.guild.update({ where: { id: g.id }, data: { autoApprove: true } });
    await requestToJoin(directory, as(p.maelis), { guildId: g.id, fromServerId: NEW_SERVER, commitment: "EVERY_RAID" });
    const [team] = await teamsOf(g);
    expect(await prisma.teamMember.count({ where: { personId: p.maelis.id, teamId: team!.id, endedAt: null } })).toBe(1);
  });

  it("a second guild, a second team, and a Freelancer request are all refused", async () => {
    const g = await brandNew();
    await expect(createGuild(directory, as(p.owner), { serverId: NEW_SERVER, name: "Second", timezone: "Europe/London" }, { allowedServerIds: [NEW_SERVER] })).rejects.toBeInstanceOf(FeatureOff);
    await expect(createTeam(directory, as(p.officer), { guildId: g.id, name: "Alt Raid" } as never)).rejects.toBeInstanceOf(FeatureOff);
    await expect(requestToJoin(directory, as(p.maelis), { guildId: g.id, fromServerId: NEW_SERVER, commitment: "WHEN_FREE" })).rejects.toBeInstanceOf(FeatureOff);
    expect(await teamsOf(g)).toHaveLength(1);
    expect(await prisma.guild.count({ where: { serverId: NEW_SERVER } })).toBe(1);
  });

  it("the one team removed: approving waits with no team, a new team can be made, the old one can't come back beside it", async () => {
    const g = await brandNew();
    const [old] = await teamsOf(g);
    // Removing the one team is refused while several teams is off (LastTeam,
    // engineering's review of PR 92), so it's removed as if before the switch.
    await expect(removeTeam(directory, as(p.officer), old!.id)).rejects.toBeInstanceOf(LastTeam);
    setFeatures({ multipleTeams: true });
    await removeTeam(directory, as(p.officer), old!.id);
    setFeatures({ multipleTeams: false });
    const r = await requestToJoin(directory, as(p.maelis), { guildId: g.id, fromServerId: NEW_SERVER, commitment: "EVERY_RAID" });
    await approveRequest(directory, as(p.officer), { memberId: r.id, requestedAt: r.requestedAt, type: "RAIDER" });
    expect(await prisma.teamMember.count({ where: { personId: p.maelis.id, endedAt: null } })).toBe(0);
    await createTeam(directory, as(p.officer), { guildId: g.id, name: "Fresh Start" } as never);
    await expect(restoreTeam(directory, as(p.officer), old!.id)).rejects.toBeInstanceOf(FeatureOff);
    expect(await teamsOf(g)).toHaveLength(1);
  });

  it("the one team can't be removed while several teams is off, and nothing makes one behind the scenes", async () => {
    const g = await brandNew();
    const [old] = await teamsOf(g);
    // Removing the one team is refused while several teams is off (LastTeam,
    // engineering's review of PR 92), so it's removed as if before the switch.
    await expect(removeTeam(directory, as(p.officer), old!.id)).rejects.toBeInstanceOf(LastTeam);
    setFeatures({ multipleTeams: true });
    await removeTeam(directory, as(p.officer), old!.id);
    setFeatures({ multipleTeams: false });
    expect(await teamsOf(g)).toHaveLength(0);
  });
});

describe("QA: a staging-like guild (Freelancers, alts, two teams), every switch off", () => {
  async function stagingLike() {
    setFeatures({ freelancers: true, multipleGuilds: true, multipleTeams: true, alts: true });
    const main = await makeForeverTeam(guild, { name: "Main Raid" });
    const alt = await makeForeverTeam(guild, { name: "Alt Raid" });
    const officerActor = as(p.officer);
    await makeCharacter(p.thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
    await makeCharacter(p.thrall, { firstName: "Healbot", lastName: "Stormborn", createdAt: new Date(Date.now() + 1000) } as never);
    const { claimNamesInGuild } = await import("@ready-check/core/characters.js");
    await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.thrall.id, guild.id));
    const fl = await addFreelancer(directory, officerActor, { guildId: guild.id, personId: p.thrall.id });
    const r = await requestToJoin(directory, as(p.maelis), { guildId: guild.id, fromServerId: SERVER, commitment: "WHEN_FREE" });
    setFeatures({ freelancers: false, multipleGuilds: false, multipleTeams: false, alts: false });
    return { main, alt, fl, r };
  }

  it("a waiting Freelancer request from before: Trial on a named team works; Freelancer is feature_off; nothing auto-picks a team when there are two", async () => {
    const { main, r } = await stagingLike();
    const err = await approveRequest(directory, as(p.officer), { memberId: r.id, requestedAt: r.requestedAt, type: "FREE_LANCER", teams: "all" } as never).catch((e) => e);
    expect((await decisionRefusal(err))?.code).toBe("feature_off");
    await approveRequest(directory, as(p.officer), { memberId: r.id, requestedAt: r.requestedAt, type: "TRIAL", teamId: main.id });
    expect(await prisma.teamMember.count({ where: { personId: p.maelis.id, teamId: main.id, endedAt: null } })).toBe(1);
  });

  it("a Trial with no team named, two teams live: waits with no team (no guessing)", async () => {
    const { r } = await stagingLike();
    await approveRequest(directory, as(p.officer), { memberId: r.id, requestedAt: r.requestedAt, type: "TRIAL" });
    expect(await prisma.teamMember.count({ where: { personId: p.maelis.id, endedAt: null } })).toBe(0);
  });

  it("an existing Freelancer with two characters can be added with their main alone, and still ends cleanly", async () => {
    const { main, fl } = await stagingLike();
    const chars = await prisma.character.findMany({ where: { personId: p.thrall.id }, orderBy: { createdAt: "asc" } });
    await expect(addToTeam(directory, as(p.officer), { teamId: main.id, personId: p.thrall.id, type: "RAIDER", characterIds: chars.map((c) => c.id), mainId: chars[0]!.id } as never)).rejects.toBeInstanceOf(FeatureOff);
    await addToTeam(directory, as(p.officer), { teamId: main.id, personId: p.thrall.id, type: "RAIDER", characterIds: [chars[0]!.id], mainId: chars[0]!.id } as never);
    await endFreelancer(directory, as(p.officer), fl.id);
    await expect(restoreFreelancer(directory, as(p.officer), fl.id)).rejects.toBeInstanceOf(FeatureOff);
  });

  it("boot warns about all three, and never stops", async () => {
    await stagingLike();
    const { warnings } = await featureLines();
    expect(warnings.join("\n")).toMatch(/FEATURE_FREELANCERS[\s\S]*FEATURE_MULTIPLE_TEAMS[\s\S]*FEATURE_ALTS/);
  });
});
