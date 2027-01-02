import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { ACTIONS, AGENT_REFUSED, checkAccess, guildStanding, type Actor, type Standing } from "@ready-check/core/accessControl.js";
import {
  makeCharacter,
  makeGuildMember,
  makePerson,
  makeRosterCharacter,
  makeTeamMember,
} from "../../../../../test/forever.js";
import { ALLOWED, asPerson, optionsFor, targetFor } from "./expectations.js";
import { OTHER_SERVER, PERSONAS, ROLE, SERVER, buildWorld, setGuild, type Persona, type World } from "./world.js";

// C2 task 6, the edge cases: server owner alone and with an officer role,
// two guilds on one server, a team from another guild, the cache not ready,
// a role lost between two checks, the confirm setting, agent and system actors.

const ANYONE = ["character.manageOwn", "profile.manageOwn", "membership.viewOwn", "audit.viewOwn", "join.withdraw"] as const;

let world: World;
beforeEach(async () => {
  world = await buildWorld();
});

const standingOf = async (persona: Persona, guild = world.guildA) =>
  guildStanding(world.directory, asPerson(world, persona), guild.id);

describe("standing in guild A", () => {
  const expected: Record<Persona, Standing> = {
    outsider: "OUTSIDER",
    visitor: "VISITOR",
    declined: "VISITOR",
    left: "VISITOR",
    pending: "PENDING",
    member: "MEMBER",
    teamMember: "MEMBER",
    endedTeamMember: "MEMBER",
    officer: "OFFICER",
    raidLead: "OFFICER",
    officerNoRow: "OFFICER",
    pendingOfficer: "OFFICER",
    leader: "GUILD_LEADER",
    owner: "VISITOR",
    bOfficer: "VISITOR",
    bLeader: "VISITOR",
  };
  it.each(PERSONAS)("%s", async (persona) => {
    const result = await standingOf(persona);
    expect(result.standing).toBe(expected[persona]);
    expect(result.cacheReady).toBe(true);
    expect(result.serverOwner).toBe(persona === "owner");
  });
});

describe("server owner", () => {
  it("alone can only map the guild leader role, besides what any visitor can do", async () => {
    const actor = asPerson(world, "owner");
    for (const action of ACTIONS.filter((a) => a !== "guild.create")) {
      const allowed = ALLOWED[action].includes("owner");
      expect(await checkAccess(world.directory, actor, action, targetFor(world, action, "owner"), optionsFor(world)), action).toBe(allowed);
    }
    expect(ALLOWED["guild.mapLeaderRole"]).toContain("owner");
    expect(ALLOWED["guild.settings"]).not.toContain("owner");
  });

  it("who also holds an officer role is an officer as well, and keeps the owner's fail-safe", async () => {
    world.directory.setOwner(SERVER, world.people.officer.discordId);
    expect(await standingOf("officer")).toEqual({ standing: "OFFICER", serverOwner: true, cacheReady: true, membership: "MEMBER" });
    const actor = asPerson(world, "officer");
    const at = (action: string) => checkAccess(world.directory, actor, action, targetFor(world, action, "officer"), optionsFor(world));
    expect(await at("join.decide")).toBe(true);
    expect(await at("guild.mapLeaderRole")).toBe(true);
    expect(await at("guild.settings")).toBe(false);
    expect(await at("guild.mapOfficerRole")).toBe(false);
  });

  it("of another server has no owner powers here", async () => {
    world.directory.setOwner(OTHER_SERVER, world.people.visitor.discordId);
    expect((await standingOf("visitor")).serverOwner).toBe(false);
    const target = { guildId: world.guildA.id };
    expect(await checkAccess(world.directory, asPerson(world, "visitor"), "guild.mapLeaderRole", target)).toBe(false);
  });

  // The spec's target names a guild, a team or a person, but guild.create is
  // about a server. Settle the target's shape, then test: allowed for the
  // owner of that server only, refused for its guild leaders and officers,
  // and refused for the owner of another server.
  it("guild.create: only the server's owner, for that server", async () => {
    const create = (persona: Persona, serverId: string) =>
      checkAccess(world.directory, asPerson(world, persona), "guild.create", { serverId });
    expect(await create("owner", SERVER)).toBe(true);
    expect(await create("owner", OTHER_SERVER)).toBe(false);
    for (const persona of ["leader", "officer", "member", "visitor"] as const) {
      expect(await create(persona, SERVER), persona).toBe(false);
    }
    // Naming a guild instead of a server isn't enough.
    expect(await checkAccess(world.directory, asPerson(world, "owner"), "guild.create", { guildId: world.guildA.id })).toBe(false);
  });
});

describe("two guilds on one server", () => {
  it("never share officers or guild leaders", async () => {
    expect((await standingOf("officer", world.guildB)).standing).toBe("VISITOR");
    expect((await standingOf("leader", world.guildB)).standing).toBe("VISITOR");
    expect((await standingOf("bOfficer", world.guildB)).standing).toBe("OFFICER");
    expect((await standingOf("bLeader", world.guildB)).standing).toBe("GUILD_LEADER");

    const inB = (persona: Persona, action: string) =>
      checkAccess(world.directory, asPerson(world, persona), action, { guildId: world.guildB.id });
    expect(await inB("leader", "guild.settings")).toBe(false);
    expect(await inB("officer", "join.decide")).toBe(false);
    expect(await inB("bLeader", "guild.settings")).toBe(true);
    expect(await inB("bOfficer", "join.decide")).toBe(true);
  });

  it("count a mapped role only on its own server, even when another server's role has the same id", async () => {
    // Guild C (server 2) maps the same role id as guild A's officer role.
    const both = await makePerson({ discordId: "800000000000000001", displayName: "Two servers" });
    world.directory.join(SERVER, both.discordId, []);
    world.directory.join(OTHER_SERVER, both.discordId, [ROLE.aOfficer]);
    const actor: Actor = { kind: "person", person: both };
    expect((await guildStanding(world.directory, actor, world.guildC.id)).standing).toBe("OFFICER");
    expect((await guildStanding(world.directory, actor, world.guildA.id)).standing).toBe("VISITOR");
    expect(await checkAccess(world.directory, actor, "join.decide", { guildId: world.guildA.id })).toBe(false);

    // And guild A's officer, who holds that role only on server 1, is an outsider to guild C.
    expect((await standingOf("officer", world.guildC)).standing).toBe("OUTSIDER");
  });
});

describe("a team from another guild", () => {
  it.each(ACTIONS)("%s is refused, even for both guilds' leaders", async (action) => {
    for (const [persona, guild, team] of [
      ["leader", world.guildA, world.teamB1],
      ["bLeader", world.guildB, world.teamA1],
      ["teamMember", world.guildB, world.teamA1],
    ] as const) {
      const target = { ...targetFor(world, action, persona), guildId: guild.id, teamId: team.id };
      expect(await checkAccess(world.directory, asPerson(world, persona), action, target, optionsFor(world)), persona).toBe(false);
    }
  });

  it("is refused when the team doesn't exist", async () => {
    const target = { guildId: world.guildA.id, teamId: "00000000-0000-4000-8fff-000000000000" };
    expect(await checkAccess(world.directory, asPerson(world, "leader"), "roster.manage", target)).toBe(false);
  });
});

describe("member cache not ready for the server", () => {
  beforeEach(() => {
    world.directory.setReady(SERVER, false);
  });

  it("makes nobody an officer or guild leader there", async () => {
    for (const persona of PERSONAS) {
      const result = await standingOf(persona);
      expect(result.cacheReady).toBe(false);
      expect(["OFFICER", "GUILD_LEADER"], persona).not.toContain(result.standing);
    }
  });

  it.each(PERSONAS)("allows %s only the actions anyone may do", async (persona) => {
    for (const action of ACTIONS) {
      const target = targetFor(world, action, persona);
      const allowed = (ANYONE as readonly string[]).includes(action) && ALLOWED[action].includes(persona);
      expect(await checkAccess(world.directory, asPerson(world, persona), action, target, optionsFor(world)), action).toBe(allowed);
    }
  });

  it("leaves guilds on other servers alone", async () => {
    const target = { guildId: world.guildC.id };
    const officerOfC = await makePerson({ discordId: "800000000000000002", displayName: "C officer" });
    world.directory.join(OTHER_SERVER, officerOfC.discordId, [ROLE.aOfficer]);
    expect(await checkAccess(world.directory, { kind: "person", person: officerOfC }, "join.decide", target)).toBe(true);
  });
});

describe("a role lost between two checks", () => {
  it("refuses the second check", async () => {
    const target = targetFor(world, "join.decide", "officer");
    const officer = asPerson(world, "officer");
    expect(await checkAccess(world.directory, officer, "join.decide", target)).toBe(true);
    world.directory.removeRole(SERVER, world.people.officer.discordId, ROLE.aOfficer);
    expect(await checkAccess(world.directory, officer, "join.decide", target)).toBe(false);
    // Still an approved member.
    expect(await checkAccess(world.directory, officer, "guild.view", { guildId: world.guildA.id })).toBe(true);
  });

  it("drops a guild leader to what their membership gives", async () => {
    const leader = asPerson(world, "leader");
    const target = { guildId: world.guildA.id };
    expect(await checkAccess(world.directory, leader, "guild.settings", target)).toBe(true);
    world.directory.removeRole(SERVER, world.people.leader.discordId, ROLE.aLeader);
    expect(await checkAccess(world.directory, leader, "guild.settings", target)).toBe(false);
    expect(await checkAccess(world.directory, leader, "join.decide", target)).toBe(false);
    expect((await standingOf("leader")).standing).toBe("MEMBER");
  });

  it("keeps the officer while one of their two officer roles remains", async () => {
    world.directory.join(SERVER, world.people.officer.discordId, [ROLE.aOfficer, ROLE.aRaidLead]);
    world.directory.removeRole(SERVER, world.people.officer.discordId, ROLE.aOfficer);
    expect((await standingOf("officer")).standing).toBe("OFFICER");
  });
});

describe("officers confirmed by the guild leader", () => {
  const confirm = (persona: Persona) =>
    prisma.guildMember.update({
      where: { guildId_personId: { guildId: world.guildA.id, personId: world.people[persona].id } },
      data: { confirmedAsOfficerAt: new Date("2026-12-20T00:00:00Z") },
    });

  it("off: the role alone is enough, confirmed or not", async () => {
    await confirm("raidLead");
    expect((await standingOf("officer")).standing).toBe("OFFICER");
    expect((await standingOf("raidLead")).standing).toBe("OFFICER");
  });

  it("on: an unconfirmed officer counts only as their membership", async () => {
    await setGuild(world.guildA, { leaderConfirmsOfficers: true });
    expect((await standingOf("officer")).standing).toBe("MEMBER");
    expect((await standingOf("pendingOfficer")).standing).toBe("PENDING");
    expect((await standingOf("officerNoRow")).standing).toBe("VISITOR");
    const target = targetFor(world, "join.decide", "officer");
    expect(await checkAccess(world.directory, asPerson(world, "officer"), "join.decide", target)).toBe(false);
  });

  it("on: a confirmed officer is an officer", async () => {
    await setGuild(world.guildA, { leaderConfirmsOfficers: true });
    await confirm("officer");
    expect((await standingOf("officer")).standing).toBe("OFFICER");
    const target = targetFor(world, "join.decide", "officer");
    expect(await checkAccess(world.directory, asPerson(world, "officer"), "join.decide", target)).toBe(true);
  });

  it("on: a confirmed officer who lost the role isn't one", async () => {
    await setGuild(world.guildA, { leaderConfirmsOfficers: true });
    await confirm("officer");
    world.directory.removeRole(SERVER, world.people.officer.discordId, ROLE.aOfficer);
    expect((await standingOf("officer")).standing).toBe("MEMBER");
  });

  it("on: guild leaders need no confirmation", async () => {
    await setGuild(world.guildA, { leaderConfirmsOfficers: true });
    expect((await standingOf("leader")).standing).toBe("GUILD_LEADER");
  });
});

describe("members reading the whole audit log", () => {
  it("lets approved members read it when the guild allows, and nobody below them", async () => {
    await setGuild(world.guildA, { membersSeeAuditLog: true });
    for (const persona of PERSONAS) {
      const allowed = ALLOWED["guild.view"].includes(persona);
      const target = { guildId: world.guildA.id };
      expect(await checkAccess(world.directory, asPerson(world, persona), "audit.viewGuild", target), persona).toBe(allowed);
    }
  });
});

describe("the agent", () => {
  it.each(["officer", "leader", "member", "visitor"] as Persona[])("acting for %s gets exactly that person's access", async (persona) => {
    const agent: Actor = { kind: "agent", officer: world.people[persona] };
    for (const action of ACTIONS.filter((a) => a !== "guild.create")) {
      const target = targetFor(world, action, persona);
      const asThem = await checkAccess(world.directory, asPerson(world, persona), action, target, optionsFor(world));
      // Changing who has power stays with a person.
      const expected = AGENT_REFUSED.includes(action) ? false : asThem;
      expect(await checkAccess(world.directory, agent, action, target, optionsFor(world)), action).toBe(expected);
    }
  });

  it("loses access the moment its officer loses the role", async () => {
    const agent: Actor = { kind: "agent", officer: world.people.officer };
    const target = targetFor(world, "team.manage", "officer");
    expect(await checkAccess(world.directory, agent, "team.manage", target)).toBe(true);
    world.directory.removeRole(SERVER, world.people.officer.discordId, ROLE.aOfficer);
    expect(await checkAccess(world.directory, agent, "team.manage", target)).toBe(false);
  });
});

describe("the system", () => {
  // The spec lets the system run only jobs named in code, and doesn't yet
  // name them or what each may do. Until it does, a job nobody named is
  // refused everything.
  it.each(ACTIONS)("with a job nobody named is refused %s", async (action) => {
    const system: Actor = { kind: "system", job: "made-up-job" };
    expect(await checkAccess(world.directory, system, action, targetFor(world, action, "leader"), optionsFor(world))).toBe(false);
  });
});

describe("records from another guild", () => {
  // The guild comes from the records acted on, never only from the request.
  const asOfficer = () => asPerson(world, "officer");

  it("refuses a member row, team member or roster character from guild B under guild A", async () => {
    const stranger = await makePerson({ discordId: "stranger-b" });
    const bMember = await makeGuildMember(world.guildB, stranger);
    const bTeamMember = await makeTeamMember(world.teamB1, stranger);
    const bCharacter = await makeCharacter(stranger, { firstName: "Bguy" });
    const bRoster = await makeRosterCharacter(bTeamMember, bCharacter);
    const a = world.guildA.id;
    const officer = asOfficer();
    expect(await checkAccess(world.directory, officer, "member.remove", { guildId: a, memberId: bMember.id })).toBe(false);
    expect(await checkAccess(world.directory, officer, "roster.manage", { guildId: a, teamMemberId: bTeamMember.id })).toBe(false);
    expect(await checkAccess(world.directory, officer, "roster.manage", { guildId: a, rosterCharacterId: bRoster.id })).toBe(false);
    expect(await checkAccess(world.directory, officer, "note.write", { guildId: a, characterId: bCharacter.id })).toBe(false);
    // Named on its own, the record's own guild is used: guild A's officer is nobody there.
    expect(await checkAccess(world.directory, officer, "member.remove", { memberId: bMember.id })).toBe(false);
    // A team of guild A with a team member of guild B doesn't pass either.
    expect(
      await checkAccess(world.directory, officer, "roster.manage", { teamId: world.teamA1.id, teamMemberId: bTeamMember.id }),
    ).toBe(false);
  });

  it("allows the same records from guild A", async () => {
    const raider = world.people.teamMember;
    const member = await prisma.guildMember.findFirstOrThrow({ where: { guildId: world.guildA.id, personId: raider.id } });
    const teamMember = await prisma.teamMember.findFirstOrThrow({ where: { teamId: world.teamA1.id, personId: raider.id } });
    const character = await makeCharacter(raider, { firstName: "Araider" });
    const roster = await makeRosterCharacter(teamMember, character);
    const a = world.guildA.id;
    const officer = asOfficer();
    expect(await checkAccess(world.directory, officer, "member.remove", { guildId: a, memberId: member.id })).toBe(true);
    expect(await checkAccess(world.directory, officer, "roster.manage", { guildId: a, teamMemberId: teamMember.id })).toBe(true);
    expect(await checkAccess(world.directory, officer, "roster.manage", { guildId: a, rosterCharacterId: roster.id })).toBe(true);
    expect(await checkAccess(world.directory, officer, "note.write", { guildId: a, characterId: character.id })).toBe(true);
  });

  it("counts a character for a guild while its owner's request to join is pending", async () => {
    const character = await makeCharacter(world.people.pending, { firstName: "Hopeful" });
    const target = { guildId: world.guildA.id, characterId: character.id };
    expect(await checkAccess(world.directory, asOfficer(), "join.decide", target)).toBe(true);
    // Guild B's officer can't reach it through guild B.
    const viaB = { guildId: world.guildB.id, characterId: character.id };
    expect(await checkAccess(world.directory, asPerson(world, "bOfficer"), "note.view", viaB)).toBe(false);
  });

  it("lets a person manage only their own character", async () => {
    const mine = await makeCharacter(world.people.member, { firstName: "Mine" });
    const theirs = await makeCharacter(world.people.officer, { firstName: "Theirs" });
    const member = asPerson(world, "member");
    expect(await checkAccess(world.directory, member, "character.manageOwn", { characterId: mine.id })).toBe(true);
    expect(await checkAccess(world.directory, member, "character.manageOwn", { characterId: theirs.id })).toBe(false);
  });
});
