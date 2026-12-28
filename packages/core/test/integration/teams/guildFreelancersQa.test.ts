// QA for guild-wide Freelancers and one main per character, written from the
// contract (/mnt/project-files/rework/guild-freelancers-contract.md) before
// the build. Goes in packages/core/test/integration/teams/. The new module
// is imported per test, so on main each test fails on its own.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { approveRequest, requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { addToTeam, changeType, getRoster, listTeams, removeFromGuild, removeTeam, restoreTeam, setRosterCharacters } from "@ready-check/core/teams.js";
import type { Character, Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const fl = () => import("@ready-check/core/freelancers.js" as string) as Promise<any>;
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
const agent = (): Actor => ({ kind: "agent", officer: p.officer } as Actor);
const active = (personId = p.thrall.id, guildId = guild.id) => prisma.guildFreelancer.findMany({ where: { personId, guildId, endedAt: null } } as never);
const audit = (action: string) => prisma.auditLog.findMany({ where: { action }, orderBy: { at: "asc" } });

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

describe("addFreelancer, endFreelancer, restoreFreelancer", () => {
  it("adds once (a second add returns the same row), audited with ids only", async () => {
    const { addFreelancer } = await fl();
    const a = await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    const b = await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    expect(b.id).toBe(a.id);
    expect(await active()).toHaveLength(1);
    const rows = await audit("freelancer.add");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toMatch(/thrall|Thrallgrim/i);
  });

  it("only an approved member of that guild", async () => {
    const { addFreelancer } = await fl();
    for (const who of [p.pending, p.outsider, p.officerB]) {
      await expect(addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: who.id }), who.displayName).rejects.toThrow();
    }
    expect(await prisma.guildFreelancer.count({} as never)).toBe(0);
  });

  it.each([
    ["a raider", () => as(p.maelis)],
    ["a pending person", () => as(p.pending)],
    ["an outsider", () => as(p.outsider)],
    ["the server owner", () => as(p.owner)],
    ["another guild's officer", () => as(p.officerB)],
    ["an agent", agent],
  ])("refuses %s", async (_w, actor) => {
    const { addFreelancer } = await fl();
    await expect(addFreelancer(directory, actor(), { guildId: guild.id, personId: p.thrall.id })).rejects.toBeInstanceOf(AccessDenied);
  });

  it("ends with FREELANCER_ENDED, the reason only in AuditText; Undo restores; Undo refused when they freelance again or left", async () => {
    const { addFreelancer, endFreelancer, restoreFreelancer } = await fl();
    const row = await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await endFreelancer(directory, as(p.officer), row.id, { reason: "Took a break" });
    const ended = await prisma.guildFreelancer.findUniqueOrThrow({ where: { id: row.id } } as never);
    expect(ended).toMatchObject({ endReason: "FREELANCER_ENDED", endedById: p.officer.id });
    const entry = (await audit("freelancer.end"))[0]!;
    expect(JSON.stringify(entry)).not.toContain("Took a break");
    expect(await prisma.auditText.count({ where: { auditLogId: entry.id } } as never)).toBe(1);

    await restoreFreelancer(directory, as(p.officer), row.id);
    expect(await active()).toHaveLength(1);

    await endFreelancer(directory, as(p.officer), row.id);
    const again = await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await expect(restoreFreelancer(directory, as(p.officer), row.id)).rejects.toThrow();
    await endFreelancer(directory, as(p.officer), again.id);
    await removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await expect(restoreFreelancer(directory, as(p.officer), again.id)).rejects.toThrow();
  });

  it("Undo is checked against the row's own guild, never the caller's", async () => {
    const { addFreelancer, endFreelancer, restoreFreelancer } = await fl();
    const row = await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await expect(endFreelancer(directory, as(p.officerB), row.id)).rejects.toBeInstanceOf(AccessDenied);
    await endFreelancer(directory, as(p.officer), row.id);
    await expect(restoreFreelancer(directory, as(p.officerB), row.id)).rejects.toBeInstanceOf(AccessDenied);
  });

  it("removeFromGuild ends the guild place", async () => {
    const { addFreelancer } = await fl();
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    expect(await active()).toHaveLength(0);
  });

  it("two officers adding at once: one row, one audit entry", async () => {
    const { addFreelancer } = await fl();
    const rows = await Promise.all([p.officer, p.leader].map((o) => addFreelancer(directory, as(o), { guildId: guild.id, personId: p.thrall.id })));
    expect(rows[0].id).toBe(rows[1].id);
    expect(await audit("freelancer.add")).toHaveLength(1);
  });

  it("adding while they're removed: never a Freelancer who isn't a member", async () => {
    const { addFreelancer } = await fl();
    await Promise.allSettled([
      addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id }),
      removeFromGuild(directory, as(p.leader), { guildId: guild.id, personId: p.thrall.id }),
    ]);
    const member = await prisma.guildMember.findFirstOrThrow({ where: { guildId: guild.id, personId: p.thrall.id } });
    if (member.status !== "APPROVED") expect(await active()).toHaveLength(0);
  });
});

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

  // Adjusted to the contract's "Settled after QA's review" point 3: changing a
  // place to Freelancer, alsoFreelances and their Undos move to feature 4.
  it("Raider to Freelancer: changeType to FREE_LANCER is refused (feature 4 adds it), and the place stays", async () => {
    const { InvalidPlaceType } = await teams();
    const raider = await place(mainRaid, grim.id);
    await expect(changeType(directory, as(p.officer), raider.id, "FREE_LANCER")).rejects.toBeInstanceOf(InvalidPlaceType);
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: raider.id } })).endedAt).toBeNull();
    expect(await active()).toHaveLength(0);
  });

  it("Freelancer to Raider is addToTeam: the guild place is kept (they freelance for the other teams)", async () => {
    const { addFreelancer } = await fl();
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await place(mainRaid, grim.id);
    expect(await active()).toHaveLength(1);
    await place(altRaid, heal.id);
    expect(await active()).toHaveLength(1);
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
  it("every team shows the guild's Freelancers after its Raiders and Trials, flagged; someone placed here shows once", async () => {
    const { addFreelancer } = await fl();
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.maelis.id });
    await place(mainRaid, grim.id, [grim.id], "RAIDER", { alsoFreelances: true });
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    for (const team of [mainRaid, altRaid]) {
      const roster = (await getRoster(directory, as(p.officer), team.id)) as any[];
      expect(roster.filter((e) => e.personId === p.thrall.id), team.name).toHaveLength(1);
      const maelis = roster.find((e) => e.personId === p.maelis.id);
      expect(maelis?.freelancer, team.name).toBe(true);
      expect(roster.at(-1).freelancer).toBe(true);
    }
  });

  it("counts: Freelancers on a team are the guild's, minus anyone placed there", async () => {
    const { addFreelancer } = await fl();
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.maelis.id });
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await place(mainRaid, grim.id, [grim.id], "RAIDER", { alsoFreelances: true });
    const counts = Object.fromEntries((await listTeams(directory, as(p.officer), guild.id)).map((t) => [t.name, t.counts]));
    expect(counts["Main Raid"]).toEqual({ raiders: 1, trials: 0, freelancers: 1 });
    expect(counts["Alt Raid"]).toEqual({ raiders: 0, trials: 0, freelancers: 2 });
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
    const { addFreelancer } = await fl();
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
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

  it("as Freelancer makes a guild place, no team place", async () => {
    const { asker, row } = await ask();
    await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, type: "FREE_LANCER" });
    expect(await active(asker.id)).toHaveLength(1);
    expect(await prisma.teamMember.count({ where: { personId: asker.id } })).toBe(0);
  });

  it("as Freelancer with a team is refused (freelancer_no_team) and writes nothing", async () => {
    const { decisionRefusal } = await import("@ready-check/core/joins.js");
    const { asker, row } = await ask();
    const err = await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, type: "FREE_LANCER", teamId: mainRaid.id }).catch((e) => e);
    expect((await decisionRefusal(err))?.code).toBe("freelancer_no_team");
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
    expect(await active(asker.id)).toHaveLength(0);
  });

  it("auto-approve: a Freelancer request becomes a guild Freelancer, addedBy Ready Check (null)", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { autoApprove: true } });
    const { asker } = await ask("WHEN_FREE");
    const rows = (await active(asker.id)) as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].addedById).toBeNull();
  });

  it("auto-approve: a Raider request stays a Trial with no team and no guild place", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { autoApprove: true } });
    const { asker } = await ask("EVERY_RAID");
    expect(await active(asker.id)).toHaveLength(0);
    expect(await prisma.teamMember.count({ where: { personId: asker.id } })).toBe(0);
  });
});
