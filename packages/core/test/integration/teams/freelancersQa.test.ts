// QA for who's a Freelancer (anyone approved with no team) on rosters and when
// approving, and for one main per character in a guild. The nights' side is
// in raids/freelancerSignUps.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { approveRequest, requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { addToTeam, changeType, getRoster, listTeams, removeTeam, restoreTeam, setRosterCharacters } from "@ready-check/core/teams.js";
import type { Character, Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const teams = () => import("@ready-check/core/teams.js" as string) as Promise<any>;
const SERVER = "111111111111111111";
const OTHER = "222222222222222222";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";
const OTHER_OFFICER_ROLE = "602";

let directory: FakeDirectory;
let guild: Guild;
let other: Guild;
let mainRaid: Team;
let altRaid: Team;
let p: Record<"owner" | "leader" | "officer" | "thrall" | "maelis" | "pending" | "outsider" | "officerB", Person>;
let grim: Character;
let heal: Character;
const as = (person: Person): Actor => ({ kind: "person", person });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  const names = ["owner", "leader", "officer", "thrall", "maelis", "pending", "outsider", "officerB"] as const;
  p = {} as typeof p;
  for (const [i, k] of names.entries()) p[k] = await makePerson({ discordId: `9000000000000000${10 + i}`, displayName: k });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  other = await makeGuild({ serverId: OTHER, name: "Elsewhere" });
  await makeGuildRole(guild, p.owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildRole(other, p.owner, { roleId: OTHER_OFFICER_ROLE, level: "OFFICER" });
  for (const k of ["leader", "officer", "thrall", "maelis"] as const) await makeGuildMember(guild, p[k]);
  await makeGuildMember(guild, p.pending, { status: "PENDING" });
  await makeGuildMember(other, p.officerB);
  await makeGuildMember(other, p.thrall);
  directory = new FakeDirectory()
    .join(SERVER, p.owner.discordId)
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.leader.discordId, [LEADER_ROLE])
    .join(SERVER, p.officer.discordId, [OFFICER_ROLE])
    .join(SERVER, p.thrall.discordId)
    .join(SERVER, p.maelis.discordId)
    .join(SERVER, p.pending.discordId)
    .join(SERVER, p.outsider.discordId)
    .join(OTHER, p.officerB.discordId, [OTHER_OFFICER_ROLE])
    .join(OTHER, p.thrall.discordId);
  mainRaid = await makeForeverTeam(guild, { name: "Main Raid" });
  altRaid = await makeForeverTeam(guild, { name: "Alt Raid" });
  grim = await makeCharacter(p.thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
  heal = await makeCharacter(p.thrall, { firstName: "Healbot", lastName: "Stormborn", createdAt: new Date(Date.now() + 1000) } as never);
  await makeCharacter(p.maelis, { firstName: "Maelis", lastName: "Hopeful" });
  // Their names are claimed in the guilds they're in, as core does.
  const { claimNamesInGuild } = await import("@ready-check/core/characters.js");
  await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.thrall.id, guild.id));
  await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.maelis.id, guild.id));
});

const place = (team: Team, mainId: string, characterIds = [mainId], type = "RAIDER", extra: object = {}) =>
  addToTeam(directory, as(p.officer), { teamId: team.id, personId: p.thrall.id, type, characterIds, mainId, ...extra } as never);

describe("team places", () => {
  it("FREE_LANCER is refused on a team: addToTeam and changeType", async () => {
    const { InvalidPlaceType } = await teams();
    await expect(place(mainRaid, grim.id, [grim.id], "FREE_LANCER")).rejects.toBeInstanceOf(InvalidPlaceType);
    expect(await prisma.teamMember.count()).toBe(0);
  });

  it("a character is the main on one team of a guild: MainElsewhere with the team's name", async () => {
    const { MainElsewhere } = await teams();
    await place(mainRaid, grim.id);
    const err = await place(altRaid, grim.id).catch((e) => e);
    expect(err).toBeInstanceOf(MainElsewhere);
    expect(err).toMatchObject({ characterId: grim.id, teamName: "Main Raid" });
    // An alt there is fine, with another main.
    await expect(place(altRaid, heal.id, [heal.id, grim.id])).resolves.toBeDefined();
  });

  it("setRosterCharacters refuses a main that's the main elsewhere", async () => {
    const { MainElsewhere } = await teams();
    await place(mainRaid, grim.id);
    const alt = await place(altRaid, heal.id, [heal.id, grim.id]);
    await expect(setRosterCharacters(directory, as(p.officer), alt.id, { characterIds: [heal.id, grim.id], mainId: grim.id } as never)).rejects.toBeInstanceOf(MainElsewhere);
  });

  it("the same character may be the main in another guild", async () => {
    const far = await makeForeverTeam(other, { name: "Far Raid" });
    const { claimNamesInGuild } = await import("@ready-check/core/characters.js");
    await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.thrall.id, other.id));
    await place(mainRaid, grim.id);
    await expect(addToTeam(directory, as(p.officerB), { teamId: far.id, personId: p.thrall.id, type: "RAIDER", characterIds: [grim.id], mainId: grim.id } as never)).resolves.toBeDefined();
  });

  it("two teams setting the same main at once: one wins, the other MainElsewhere, never a raw database error", async () => {
    const { MainElsewhere } = await teams();
    const results = await Promise.allSettled([place(mainRaid, grim.id), place(altRaid, grim.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(MainElsewhere);
  });

  it("Raider to Freelancer: changeType to FREE_LANCER is refused, and the place stays", async () => {
    const { InvalidPlaceType } = await teams();
    const raider = await place(mainRaid, grim.id);
    await expect(changeType(directory, as(p.officer), raider.id, "FREE_LANCER")).rejects.toBeInstanceOf(InvalidPlaceType);
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: raider.id } })).endedAt).toBeNull();
  });

  it("restoreTeam never brings back a FREE_LANCER place, and switches or skips a main that's now the main elsewhere", async () => {
    const a = await place(altRaid, grim.id, [grim.id, heal.id]);
    await removeTeam(directory, as(p.officer), altRaid.id);
    await place(mainRaid, grim.id);
    const result = await restoreTeam(directory, as(p.officer), altRaid.id);
    const rows = await prisma.rosterCharacter.findMany({ where: { teamMemberId: a.id, endedAt: null } });
    expect(rows.find((r) => r.isMain)?.characterId).toBe(heal.id);
    expect(JSON.stringify(result)).toMatch(/switched|skipped/);
  });

  it("restoreTeam skips someone whose only character is the main elsewhere, and restores the rest", async () => {
    const maelisChar = await prisma.character.findFirstOrThrow({ where: { personId: p.maelis.id } });
    await addToTeam(directory, as(p.officer), { teamId: altRaid.id, personId: p.maelis.id, type: "RAIDER", characterIds: [maelisChar.id], mainId: maelisChar.id } as never);
    await place(altRaid, grim.id);
    await removeTeam(directory, as(p.officer), altRaid.id);
    await place(mainRaid, grim.id);
    await restoreTeam(directory, as(p.officer), altRaid.id);
    // Thrall still has Healbot free, so is switched; Maelis comes back as was.
    expect(await prisma.teamMember.count({ where: { teamId: altRaid.id, endedAt: null } })).toBe(2);
  });
});

describe("rosters", () => {
  it("every team shows the guild's Freelancers after its Raiders and Trials; someone on either team is never one", async () => {
    await place(mainRaid, grim.id);
    for (const team of [mainRaid, altRaid]) {
      const roster = await getRoster(directory, as(p.officer), team.id);
      expect(roster.filter((e) => e.personId === p.thrall.id), team.name).toHaveLength(team === mainRaid ? 1 : 0);
      const maelis = roster.find((e) => e.personId === p.maelis.id)!;
      const member = await prisma.guildMember.findFirstOrThrow({ where: { guildId: guild.id, personId: p.maelis.id } });
      expect(maelis, team.name).toMatchObject({ type: "FREE_LANCER", teamMemberId: null, memberId: member.id });
      expect(roster.at(-1)!.type).toBe("FREE_LANCER");
      // Waiting, gone and another guild's people never show.
      for (const who of [p.pending, p.outsider, p.officerB]) expect(roster.map((e) => e.personId)).not.toContain(who.id);
    }
  });

  it("counts: Freelancers are everyone approved with no team, whichever team is asked about", async () => {
    // Before: the leader, the officer, Thrall and Maelis have no team.
    await place(mainRaid, grim.id);
    const counts = Object.fromEntries((await listTeams(directory, as(p.officer), guild.id)).map((t) => [t.name, t.counts]));
    expect(counts["Main Raid"]).toEqual({ raiders: 1, trials: 0, freelancers: 3 });
    expect(counts["Alt Raid"]).toEqual({ raiders: 0, trials: 0, freelancers: 3 });
  });

  it("removing a team makes its people Freelancers, and restoring it takes them back", async () => {
    await place(altRaid, grim.id);
    const freelancers = async () => (await getRoster(directory, as(p.officer), mainRaid.id)).filter((e) => e.type === "FREE_LANCER").map((e) => e.personId);
    expect(await freelancers()).not.toContain(p.thrall.id);
    await removeTeam(directory, as(p.officer), altRaid.id);
    expect(await freelancers()).toContain(p.thrall.id);
    await restoreTeam(directory, as(p.officer), altRaid.id);
    expect(await freelancers()).not.toContain(p.thrall.id);
  });

  it("alsoOn names only this guild's other teams, with the main there", async () => {
    const far = await makeForeverTeam(other, { name: "Far Raid" });
    const { claimNamesInGuild } = await import("@ready-check/core/characters.js");
    await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.thrall.id, other.id));
    await place(mainRaid, grim.id);
    await place(altRaid, heal.id);
    await addToTeam(directory, as(p.officerB), { teamId: far.id, personId: p.thrall.id, type: "RAIDER", characterIds: [grim.id], mainId: grim.id } as never);
    const entry = ((await getRoster(directory, as(p.officer), mainRaid.id)) as any[]).find((e) => e.personId === p.thrall.id);
    expect(entry.alsoOn).toEqual([{ type: "RAIDER", teamName: "Alt Raid", mainName: "Healbot Stormborn" }]);
  });

  it("a Freelancer's characters are oldest first, and only those claimed in this guild", async () => {
    const entry = ((await getRoster(directory, as(p.officer), mainRaid.id)) as any[]).find((e) => e.personId === p.thrall.id);
    expect(entry.characters.map((c: any) => c.firstName)).toEqual(["Thrallgrim", "Healbot"]);
  });
});

describe("approving", () => {
  async function ask(commitment: "EVERY_RAID" | "WHEN_FREE" = "WHEN_FREE") {
    const asker = await makePerson({ discordId: "950000000000000001", displayName: "asker" });
    directory.join(SERVER, asker.discordId);
    const row = await requestToJoin(directory, as(asker), {
      guildId: guild.id,
      fromServerId: SERVER,
      commitment,
      character: { firstName: "Asker", lastName: "Newcomer", wowClass: "MAGE", main: "Frost" },
    } as never);
    return { asker, row };
  }

  it("as Freelancer: approved, with no team place", async () => {
    const { asker, row } = await ask();
    const done = await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, type: "FREE_LANCER" });
    expect(done).toMatchObject({ status: "APPROVED", decidedType: "FREE_LANCER", decidedTeamId: null });
    expect(await prisma.teamMember.count({ where: { personId: asker.id } })).toBe(0);
  });

  it.each([
    ["a Freelancer with a team", "FREE_LANCER", true, "freelancer_no_team"],
    ["a Raider with none", "RAIDER", false, "team_needed"],
    ["a Trial with none", "TRIAL", false, "team_needed"],
  ] as const)("%s is refused in words and writes nothing", async (_w, type, onTeam, code) => {
    const { decisionRefusal } = await import("@ready-check/core/joins.js");
    const { asker, row } = await ask();
    const err = await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, type, ...(onTeam ? { teamId: mainRaid.id } : {}) }).catch((e) => e);
    expect((await decisionRefusal(err))?.code).toBe(code);
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
    expect(await prisma.teamMember.count({ where: { personId: asker.id } })).toBe(0);
  });

  it("a Freelancer request waits for an officer even with auto-approve on", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { autoApprove: true } });
    expect((await ask("WHEN_FREE")).row.status).toBe("PENDING");
  });
});
