// QA for "Pick now or Decide later" (approve-team-checkboxes-contract.md,
// last section), written before the build. Goes in
// packages/core/test/integration/teams/. New things are read per test, so on
// main each test fails on its own. Names follow the contract
// (setFreelancerTeams(directory, actor, guildFreelancerId, version, teams),
// GuildFreelancer.version); rename to the build's, keep what they check.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { type Actor } from "@ready-check/core/accessControl.js";
import { approveRequest, requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { getRoster, listTeams, removeFromGuild, removeTeam, restoreTeam } from "@ready-check/core/teams.js";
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
let otherTeam: Team;
let p: Record<"owner" | "leader" | "officer" | "thrall" | "maelis" | "pending" | "outsider" | "officerB", Person>;
let grim: Character;
let heal: Character;
const as = (person: Person): Actor => ({ kind: "person", person });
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
  otherTeam = await makeForeverTeam(other, { name: "Main Raid" });
  grim = await makeCharacter(p.thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
  heal = await makeCharacter(p.thrall, { firstName: "Healbot", lastName: "Stormborn", createdAt: new Date(Date.now() + 1000) } as never);
  await makeCharacter(p.maelis, { firstName: "Maelis", lastName: "Hopeful" });
  // Their names are claimed in the guilds they're in, as core does.
  const { claimNamesInGuild } = await import("@ready-check/core/characters.js");
  await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.thrall.id, guild.id));
  await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.maelis.id, guild.id));
});


const request = () => prisma.guildMember.findFirstOrThrow({ where: { guildId: guild.id, personId: p.pending.id } });
const approve = async (input: object, actor: Actor = as(p.officer)) => {
  const row = await request();
  return approveRequest(directory, actor, { memberId: row.id, requestedAt: row.requestedAt, ...input } as never);
};
const gft = () => (prisma as any).guildFreelancerTeam;
const placeOf = () => prisma.guildFreelancer.findFirstOrThrow({ where: { guildId: guild.id, personId: p.pending.id, endedAt: null } } as never) as Promise<any>;
const liveTeams = async () => ((await gft().findMany({ where: { guildFreelancerId: (await placeOf()).id, endedAt: null } })) as any[]).map((r) => r.teamId).sort();
const onRoster = async (team: Team) => {
  const roster: any = await getRoster(directory, as(p.officer), team.id);
  return JSON.stringify(roster).includes(p.pending.id);
};
/** The rule: limited = false means no active team rows, for every guild Freelancer. */
const ruleHolds = async () => {
  for (const f of (await prisma.guildFreelancer.findMany({} as never)) as any[]) {
    if (!f.limited || f.endedAt) expect(await gft().count({ where: { guildFreelancerId: f.id, endedAt: null } })).toBe(0);
  }
};

// The rule holds after every test's core calls, whatever the test checks itself.
afterEach(async () => {
  await ruleHolds();
});


const setTeams = async (actor: Actor, id: string, teamsChoice: unknown, v?: number) => {
  const { setFreelancerTeams } = await fl();
  expect(typeof setFreelancerTeams, "setFreelancerTeams is built").toBe("function");
  const row: any = await prisma.guildFreelancer.findUniqueOrThrow({ where: { id } } as never);
  return setFreelancerTeams(directory, actor, id, v ?? row.version, teamsChoice);
};
const refusal = async (err: unknown) => (await import("@ready-check/core/joins.js")).decisionRefusal(err);

describe('approveRequest with teams: "later"', () => {
  it("a Freelancer decided later is limited with no rows, on no roster, counted nowhere", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    expect(f.limited).toBe(true);
    expect(await gft().count({ where: { guildFreelancerId: f.id } })).toBe(0);
    expect(await onRoster(mainRaid)).toBe(false);
    expect(await onRoster(altRaid)).toBe(false);
    const list: any[] = (await listTeams(directory, as(p.officer), guild.id)) as never;
    expect(list.every((t) => t.counts.freelancers === 0)).toBe(true);
    await ruleHolds();
  });

  it("the audit entry says later, with no team ids", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const [entry] = await audit("join.approve");
    expect(entry!.change).toMatchObject({ after: { limited: true, teamIds: [], later: true } });
  });

  it("a team added later doesn't reach them: later never means any team", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const raid3 = await makeForeverTeam(guild, { name: "Raid Three" });
    expect(await onRoster(raid3)).toBe(false);
  });

  it('"later" for a Raider or Trial is bad_request; an empty list stays team_removed', async () => {
    expect((await refusal(await approve({ type: "TRIAL", teams: "later" }).catch((e) => e)))?.code).toBe("bad_request");
    expect((await refusal(await approve({ type: "FREE_LANCER", teams: [] }).catch((e) => e)))?.code).toBe("team_removed");
    expect((await request()).status).toBe("PENDING");
  });

  it("a guild with no teams: a Freelancer sent with later is any team, or refused, never stuck", async () => {
    // GAP: point 7 says a Freelancer in a guild with no teams is any team; core should hold that, not only the doors.
    await removeTeam(directory, as(p.officer), mainRaid.id);
    await removeTeam(directory, as(p.officer), altRaid.id);
    await approve({ type: "FREE_LANCER", teams: "later" }).catch(() => undefined);
    const f: any = await prisma.guildFreelancer.findFirst({ where: { guildId: guild.id, personId: p.pending.id, endedAt: null } } as never);
    if (f) expect(f.limited).toBe(false);
  });
});

describe("setFreelancerTeams (Pick their teams)", () => {
  it("decided later, then given teams: on those rosters only, audited, with a notice for the person", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    await setTeams(as(p.officer), f.id, [mainRaid.id]);
    expect(await liveTeams()).toEqual([mainRaid.id]);
    expect(await onRoster(mainRaid)).toBe(true);
    expect(await onRoster(altRaid)).toBe(false);
    const [entry] = await audit("freelancer.teams");
    expect(entry!.targetIds).toContain(f.id);
    expect(JSON.stringify(entry!.change)).not.toContain("Main Raid");
    await ruleHolds();
  });

  it('"all" makes them unlimited and ends any rows', async () => {
    // Pick their teams is only for someone with no team to sign up for (the coordinator's call): Main Raid's removal leaves them none.
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    await removeTeam(directory, as(p.officer), mainRaid.id);
    const f = await placeOf();
    await setTeams(as(p.officer), f.id, "all");
    expect((await placeOf()).limited).toBe(false);
    expect(await gft().count({ where: { endedAt: null } })).toBe(0);
    expect((await gft().findFirst({ where: { teamId: mainRaid.id } })).endReason).toBe("TEAM_REMOVED");
    await ruleHolds();
  });

  it("the version moves on every write: approve, set, a team removed or restored", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    const seen = [f.version];
    await setTeams(as(p.officer), f.id, [mainRaid.id]);
    seen.push((await placeOf()).version);
    await removeTeam(directory, as(p.officer), mainRaid.id);
    seen.push((await placeOf()).version);
    await restoreTeam(directory, as(p.officer), mainRaid.id);
    seen.push((await placeOf()).version);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("two officers picking at once from the same version: one wins, the other is stale, and the winner's teams stand", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    const v = f.version;
    const results = await Promise.allSettled([setTeams(as(p.officer), f.id, [mainRaid.id], v), setTeams(as(p.leader), f.id, [altRaid.id], v)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const won = results[0]!.status === "fulfilled" ? mainRaid.id : altRaid.id;
    expect(await liveTeams()).toEqual([won]);
    await ruleHolds();
  });

  it("a removed team, an empty list or another guild's team is refused, and nothing changes", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    await removeTeam(directory, as(p.officer), altRaid.id);
    for (const choice of [[altRaid.id], [], [otherTeam.id]]) {
      await expect(setTeams(as(p.officer), f.id, choice)).rejects.toThrow();
    }
    expect(await liveTeams()).toEqual([]);
  });

  it("an ended Freelancer place is refused", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    const { endFreelancer } = await fl();
    await endFreelancer(directory, as(p.officer), f.id);
    await expect(setTeams(as(p.officer), f.id, [mainRaid.id])).rejects.toThrow();
    expect(await gft().count({ where: { endedAt: null } })).toBe(0);
  });

  it.each([
    ["a raider", () => as(p.maelis)],
    ["the server owner", () => as(p.owner)],
    ["another guild's officer", () => as(p.officerB)],
    ["the agent", () => ({ kind: "agent", officer: p.officer }) as unknown as Actor],
  ])("refuses %s", async (_w, actor) => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    await expect(setTeams(actor(), f.id, [mainRaid.id])).rejects.toThrow();
    expect(await liveTeams()).toEqual([]);
  });

  it("restoreTeam never widens a limit an officer picked since the team was removed", async () => {
    // BLOCKER: restoreTeam reopens a TEAM_REMOVED row whenever the place is active and limited.
    await approve({ type: "FREE_LANCER", teams: [altRaid.id] });
    const f = await placeOf();
    await removeTeam(directory, as(p.officer), altRaid.id);
    await setTeams(as(p.officer), f.id, [mainRaid.id]);
    await restoreTeam(directory, as(p.officer), altRaid.id);
    expect(await liveTeams()).toEqual([mainRaid.id]);
  });

  it("Pick their teams is only for someone with no team to sign up for: a working limit or any team is HasTeams, and nothing changes", async () => {
    const { HasTeams, pickTeamsRefusal } = await fl();
    await approve({ type: "FREE_LANCER", teams: [altRaid.id] });
    const f = await placeOf();
    const err = await setTeams(as(p.officer), f.id, [mainRaid.id]).catch((e) => e);
    expect(err).toBeInstanceOf(HasTeams);
    expect(pickTeamsRefusal(err)).toBe("has_teams");
    expect(await liveTeams()).toEqual([altRaid.id]);
  });

  it("a stale version is worded as someone changing their teams", async () => {
    const { StaleFreelancer, pickTeamsRefusal } = await fl();
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    const err = await setTeams(as(p.officer), f.id, [mainRaid.id], f.version + 1).catch((e) => e);
    expect(err).toBeInstanceOf(StaleFreelancer);
    expect(err.message).toBe("Someone changed their teams. Here they are now.");
    expect(pickTeamsRefusal(err)).toBe("stale");
  });

  it("the engineer's sequence: Main Raid removed, Alt Raid picked, Main Raid restored: still Alt Raid only", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    const f = await placeOf();
    await removeTeam(directory, as(p.officer), mainRaid.id);
    await setTeams(as(p.officer), f.id, [altRaid.id]);
    await restoreTeam(directory, as(p.officer), mainRaid.id);
    expect(await liveTeams()).toEqual([altRaid.id]);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "freelancer.teams" } });
    // The previous list, ids only.
    expect(JSON.stringify(entry.change)).toContain(mainRaid.id);
  });

  it("decided later and all-teams-removed are one state: both counted, both fixable the same way", async () => {
    await approve({ type: "FREE_LANCER", teams: "later" });
    const f = await placeOf();
    await setTeams(as(p.officer), f.id, [altRaid.id]);
    await removeTeam(directory, as(p.officer), altRaid.id);
    expect(await liveTeams()).toEqual([]);
    await setTeams(as(p.officer), f.id, [mainRaid.id]);
    expect(await liveTeams()).toEqual([mainRaid.id]);
  });
});
