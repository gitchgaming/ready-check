// QA for approving with team checkboxes, written from the contract
// (/mnt/project-files/rework/approve-team-checkboxes-contract.md) before the
// build. Goes in packages/core/test/integration/teams/. New things are read
// per test, so on main each test fails on its own. Names follow the
// contract; rename to the build's, keep what they check.
//
// Adjusted in the build (the coordinator's points after review):
// - duplicates are removed before the cap, which is TEAMS_MAX (200), so
//   26 copies of one id approve; 201 different ids are a bad request;
// - freelancer_no_team stays while today's Approve forms do (they can still
//   send a team with Freelancer); it goes with the new screens;
// - listTeams' count is counts.freelancers.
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

describe("approveRequest with teams", () => {
  it('"all" is unlimited, with no team rows, and shows on every team with no limit', async () => {
    await approve({ type: "FREE_LANCER", teams: "all" });
    expect((await placeOf()).limited).toBe(false);
    expect(await gft().count()).toBe(0);
    expect(await onRoster(mainRaid)).toBe(true);
    expect(await onRoster(altRaid)).toBe(true);
    await ruleHolds();
  });

  it("some teams: limited to those, on their rosters only, with limitedTo A to Z", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    expect((await placeOf()).limited).toBe(true);
    expect(await liveTeams()).toEqual([mainRaid.id]);
    expect(await onRoster(mainRaid)).toBe(true);
    expect(await onRoster(altRaid)).toBe(false);
    const roster: any = await getRoster(directory, as(p.officer), mainRaid.id);
    const entry = JSON.stringify(roster);
    expect(entry).toContain('"limitedTo":["Main Raid"]');
    await ruleHolds();
  });

  it("every team listed is still a limit: a team added later isn't included", async () => {
    await approve({ type: "FREE_LANCER", teams: [altRaid.id, mainRaid.id] });
    expect((await placeOf()).limited).toBe(true);
    const raid3 = await makeForeverTeam(guild, { name: "Raid Three" });
    expect(await onRoster(raid3)).toBe(false);
  });

  it("the same team twice counts once", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id, mainRaid.id] });
    expect(await liveTeams()).toEqual([mainRaid.id]);
  });

  it("the audit entry's after has { limited, teamIds }, ids only", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    const [entry] = await audit("join.approve");
    expect(entry!.change).toMatchObject({ after: { limited: true, teamIds: [mainRaid.id] } });
    expect(JSON.stringify(entry!.change)).not.toContain("Main Raid");
  });

  it.each([
    ["an empty list", () => []],
    ["a removed team", () => [mainRaid.id]],
    ["another guild's team", () => [otherTeam.id]],
    ["a team id that isn't a UUID", () => ["main-raid"]],
  ])("refuses %s as team_removed, and nothing is approved", async (what, list) => {
    if (what === "a removed team") await removeTeam(directory, as(p.officer), mainRaid.id);
    const err = await approve({ type: "FREE_LANCER", teams: list() }).catch((e) => e);
    const { decisionRefusal } = await import("@ready-check/core/joins.js");
    expect((await decisionRefusal(err))?.code).toBe("team_removed");
    expect((await request()).status).toBe("PENDING");
  });

  it("26 copies of one team count once, under the cap", async () => {
    await approve({ type: "FREE_LANCER", teams: Array.from({ length: 26 }, () => mainRaid.id) });
    expect(await liveTeams()).toEqual([mainRaid.id]);
  });

  it("more than TEAMS_MAX different ids is bad_request, and nothing is approved", async () => {
    const { TEAMS_MAX } = await fl();
    const ids = Array.from({ length: TEAMS_MAX + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
    const err = await approve({ type: "FREE_LANCER", teams: ids }).catch((e) => e);
    const { decisionRefusal } = await import("@ready-check/core/joins.js");
    expect((await decisionRefusal(err))?.code).toBe("bad_request");
    expect((await request()).status).toBe("PENDING");
  });

  it("a team list that isn't a list or \"all\" is bad_request", async () => {
    const err = await approve({ type: "FREE_LANCER", teams: "some" }).catch((e) => e);
    const { decisionRefusal } = await import("@ready-check/core/joins.js");
    expect((await decisionRefusal(err))?.code).toBe("bad_request");
  });

  it("Freelancer with a teamId is still freelancer_no_team while today's forms stand, never a 500", async () => {
    const err = await approve({ type: "FREE_LANCER", teams: "all", teamId: mainRaid.id }).catch((e) => e);
    const { decisionRefusal } = await import("@ready-check/core/joins.js");
    expect((await decisionRefusal(err))?.code).toBe("freelancer_no_team");
    expect((await request()).status).toBe("PENDING");
  });

  it("Raider or Trial with teams is bad_request", async () => {
    const err = await approve({ type: "TRIAL", teams: "all" }).catch((e) => e);
    const { decisionRefusal } = await import("@ready-check/core/joins.js");
    expect((await decisionRefusal(err))?.code).toBe("bad_request");
  });

  it("today's forms: Freelancer with no teams sent is any team", async () => {
    await approve({ type: "FREE_LANCER" });
    expect((await placeOf()).limited).toBe(false);
    expect(await gft().count()).toBe(0);
  });

  it("team_removed is a refusal code", async () => {
    const { DECISION_REFUSALS } = await import("@ready-check/core/joins.js");
    expect(DECISION_REFUSALS).toContain("team_removed");
  });

  it("approving and removing a chosen team at once: never a live row on a removed team", async () => {
    await Promise.allSettled([approve({ type: "FREE_LANCER", teams: [mainRaid.id] }), removeTeam(directory, as(p.leader), mainRaid.id)]);
    const team = await prisma.team.findUniqueOrThrow({ where: { id: mainRaid.id } });
    if (team.removedAt) expect(await gft().count({ where: { teamId: mainRaid.id, endedAt: null } })).toBe(0);
    await ruleHolds();
  });

  it("approving and removing them from the guild at once: never a live row for an ended place", async () => {
    await Promise.allSettled([
      approve({ type: "FREE_LANCER", teams: [mainRaid.id, altRaid.id] }),
      removeFromGuild(directory, as(p.leader), { guildId: guild.id, personId: p.pending.id }),
    ]);
    await ruleHolds();
  });

  it("auto-approve as Freelancer stays unlimited", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { autoApprove: true } as never });
    await makeCharacter(p.outsider, { firstName: "Outsi", lastName: "Derling" });
    await requestToJoin(directory, as(p.outsider), { guildId: guild.id, fromServerId: SERVER, commitment: "WHEN_FREE" });
    const f = (await prisma.guildFreelancer.findFirst({ where: { guildId: guild.id, personId: p.outsider.id, endedAt: null } } as never)) as any;
    expect(f, "auto-approve made a guild Freelancer").toBeTruthy();
    expect(f.limited).toBe(false);
    await ruleHolds();
  });
});

describe("rosters and counts", () => {
  it("listTeams' freelancers counts a limited Freelancer only on their teams", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    const list: any[] = (await listTeams(directory, as(p.officer), guild.id)) as never;
    const count = (name: string) => list.find((t) => t.name === name)?.counts.freelancers;
    expect(count("Main Raid")! - count("Alt Raid")!).toBe(1);
  });

  it("removing their only team: still limited, on no roster; restoring it brings them back", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    await removeTeam(directory, as(p.officer), mainRaid.id);
    expect((await placeOf()).limited).toBe(true);
    expect(await liveTeams()).toEqual([]);
    expect(await onRoster(altRaid)).toBe(false);
    const ended = await gft().findFirst({ where: { teamId: mainRaid.id } });
    expect(ended.endReason).toBe("TEAM_REMOVED");
    await restoreTeam(directory, as(p.officer), mainRaid.id);
    expect(await liveTeams()).toEqual([mainRaid.id]);
    await ruleHolds();
  });

  it("restoreTeam doesn't bring back a row for a Freelancer ended since", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    await removeTeam(directory, as(p.officer), mainRaid.id);
    const { endFreelancer } = await fl();
    await endFreelancer(directory, as(p.officer), (await placeOf()).id);
    await restoreTeam(directory, as(p.officer), mainRaid.id);
    expect(await gft().count({ where: { endedAt: null } })).toBe(0);
  });

  it("endFreelancer ends the rows FREELANCER_ENDED; restoreFreelancer copies only live teams, never widening", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id, altRaid.id] });
    const { endFreelancer, restoreFreelancer } = await fl();
    const old = await placeOf();
    await endFreelancer(directory, as(p.officer), old.id);
    expect((await gft().findMany({ where: { guildFreelancerId: old.id } })).every((r: any) => r.endReason === "FREELANCER_ENDED")).toBe(true);
    await removeTeam(directory, as(p.officer), altRaid.id);
    await restoreFreelancer(directory, as(p.officer), old.id);
    expect((await placeOf()).limited).toBe(true);
    expect(await liveTeams()).toEqual([mainRaid.id]);
    await ruleHolds();
  });

  it("restoreFreelancer when every old team is gone: limited with none, never unlimited", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    const { endFreelancer, restoreFreelancer } = await fl();
    const old = await placeOf();
    await endFreelancer(directory, as(p.officer), old.id);
    await removeTeam(directory, as(p.officer), mainRaid.id);
    await restoreFreelancer(directory, as(p.officer), old.id).catch(() => undefined);
    const now: any = await prisma.guildFreelancer.findFirst({ where: { guildId: guild.id, personId: p.pending.id, endedAt: null } } as never);
    if (now) expect(now.limited).toBe(true);
  });

  it("removeFromGuild ends the rows FREELANCER_ENDED", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    await removeFromGuild(directory, as(p.leader), { guildId: guild.id, personId: p.pending.id });
    expect((await gft().findFirst({ where: { teamId: mainRaid.id } })).endReason).toBe("FREELANCER_ENDED");
    await ruleHolds();
  });
});

describe("the schema", () => {
  it("a row can't point at another guild's team or Freelancer (composite keys)", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    const f = await placeOf();
    await expect(gft().create({ data: { guildId: guild.id, guildFreelancerId: f.id, teamId: otherTeam.id } })).rejects.toThrow();
  });

  it("one active row per Freelancer and team", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    const f = await placeOf();
    await expect(gft().create({ data: { guildId: guild.id, guildFreelancerId: f.id, teamId: mainRaid.id } })).rejects.toThrow();
  });
});

describe("the build's own checks", () => {
  it("limitedTo lists live chosen teams A to Z, and drops a removed one", async () => {
    const raid3 = await makeForeverTeam(guild, { name: "Bwl Raid" });
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id, raid3.id, altRaid.id] });
    const read = async (team: Team) => {
      const roster: any = await getRoster(directory, as(p.officer), team.id);
      const all: any[] = Array.isArray(roster) ? roster : (roster.entries ?? roster.people ?? []);
      return all.find((e) => e.personId === p.pending.id)?.limitedTo;
    };
    expect(await read(mainRaid)).toEqual(["Alt Raid", "Bwl Raid", "Main Raid"]);
    await removeTeam(directory, as(p.officer), raid3.id);
    expect(await read(mainRaid)).toEqual(["Alt Raid", "Main Raid"]);
  });

  it("an unlimited Freelancer's limitedTo is null, and restoring a team gives them no row", async () => {
    await approve({ type: "FREE_LANCER", teams: "all" });
    await removeTeam(directory, as(p.officer), altRaid.id);
    await restoreTeam(directory, as(p.officer), altRaid.id);
    expect(await gft().count()).toBe(0);
    expect(JSON.stringify(await getRoster(directory, as(p.officer), altRaid.id))).toContain('"limitedTo":null');
  });

  it("restoreTeam doesn't reopen a row the officer took off since (another active row's team stays alone)", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id, altRaid.id] });
    await removeTeam(directory, as(p.officer), altRaid.id);
    await restoreTeam(directory, as(p.officer), altRaid.id);
    await restoreTeam(directory, as(p.officer), altRaid.id).catch(() => undefined);
    expect(await liveTeams()).toEqual([mainRaid.id, altRaid.id].sort());
    await ruleHolds();
  });

  it("a mixed-case team id is the same team", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id.toUpperCase(), mainRaid.id] });
    expect(await liveTeams()).toEqual([mainRaid.id]);
  });
});

describe("an active Freelancer place already there when approving", () => {
  const existing = async (limited: boolean, teamIds: string[] = []) => {
    const row = await prisma.guildFreelancer.create({ data: { guildId: guild.id, personId: p.pending.id, limited } as never });
    for (const teamId of teamIds) await gft().create({ data: { guildId: guild.id, guildFreelancerId: row.id, teamId } });
    return row;
  };

  it("takes the decision's limit, so the audit entry is what the place holds", async () => {
    await existing(false);
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    expect((await placeOf()).limited).toBe(true);
    expect(await liveTeams()).toEqual([mainRaid.id]);
    const [entry] = await audit("join.approve");
    expect(entry!.change).toMatchObject({ after: { limited: true, teamIds: [mainRaid.id] } });
  });

  it('"all" over a limited place makes it any team, ending its rows LIMIT_CHANGED', async () => {
    const row = await existing(true, [mainRaid.id, altRaid.id]);
    await approve({ type: "FREE_LANCER", teams: "all" });
    expect((await placeOf()).limited).toBe(false);
    const rows = (await gft().findMany({ where: { guildFreelancerId: row.id } })) as any[];
    expect(rows.every((r) => r.endedAt && r.endReason === "LIMIT_CHANGED")).toBe(true);
  });

  it("a narrower list keeps the teams still chosen and ends the rest", async () => {
    await existing(true, [mainRaid.id, altRaid.id]);
    await approve({ type: "FREE_LANCER", teams: [altRaid.id] });
    expect(await liveTeams()).toEqual([altRaid.id]);
    expect(await gft().count({ where: { teamId: altRaid.id } })).toBe(1);
  });
});

describe("team audit entries count the limit rows (QA's note)", () => {
  it("team.remove and team.restore say how many Freelancer limits they ended and brought back", async () => {
    await approve({ type: "FREE_LANCER", teams: [mainRaid.id] });
    await removeTeam(directory, as(p.officer), mainRaid.id);
    await restoreTeam(directory, as(p.officer), mainRaid.id);
    expect((await audit("team.remove"))[0]!.change).toMatchObject({ freelancerLimits: 1 });
    expect((await audit("team.restore"))[0]!.change).toMatchObject({ freelancerLimits: 1 });
  });
});
