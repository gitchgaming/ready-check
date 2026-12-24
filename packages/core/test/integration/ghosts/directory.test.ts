import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { ACTIONS, checkAccess, guildStanding, type Actor } from "@ready-check/core/accessControl.js";
import { addGhosts, withGhosts } from "@ready-check/core/ghosts.js";
import { OFFICER_ROLE, SERVER, STAGING, buildGhostWorld, type GhostWorld } from "./setup.js";

// C6 task 3: on staging, ghosts count as present members with no roles,
// behind the same MemberDirectory interface, so the most a ghost can be is
// a member. The access matrix gains ghost rows, with the cache ready and not.

const SELF_ACTIONS = ["character.manageOwn", "profile.manageOwn", "membership.viewOwn", "audit.viewOwn"];
const MEMBER_ACTIONS = ["guild.view", "roster.view"];

let world: GhostWorld;
let ghost: Actor;
let ghostId: string;
beforeEach(async () => {
  world = await buildGhostWorld();
  const [person] = await addGhosts(
    world.directory,
    world.asOfficer,
    { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40", count: 1 },
    STAGING,
  );
  ghost = { kind: "person", person };
  ghostId = person.discordId;
});

describe("withGhosts on staging", () => {
  it("counts a ghost as a member of the server, with no roles", () => {
    const directory = withGhosts(world.directory, STAGING);
    expect(directory.isMember(SERVER, ghostId)).toBe(true);
    expect(directory.roles(SERVER, ghostId)).toEqual([]);
  });

  it("gives a ghost no roles even if the cache somehow lists some", () => {
    world.directory.join(SERVER, ghostId, [OFFICER_ROLE]);
    expect(withGhosts(world.directory, STAGING).roles(SERVER, ghostId)).toEqual([]);
  });

  it("passes real people through unchanged", () => {
    const directory = withGhosts(world.directory, STAGING);
    expect(directory.roles(SERVER, world.officer.discordId)).toEqual([OFFICER_ROLE]);
    expect(directory.isMember(SERVER, "999999999999999999")).toBe(false);
    world.directory.setOwner(SERVER, world.officer.discordId);
    expect(directory.ownerId(SERVER)).toBe(world.officer.discordId);
  });

  it("never makes a ghost the server owner", () => {
    world.directory.setOwner(SERVER, ghostId);
    const owner = withGhosts(world.directory, STAGING).ownerId(SERVER);
    expect(owner === ghostId).toBe(false);
  });

  it("follows the cache's readiness", () => {
    world.directory.setReady(SERVER, false);
    expect(withGhosts(world.directory, STAGING).ready(SERVER)).toBe(false);
  });
});

describe("a ghost's standing and access on staging", () => {
  it("is a member, never more, even when the cache lists the officer role for it", async () => {
    world.directory.join(SERVER, ghostId, [OFFICER_ROLE]);
    const { standing } = await guildStanding(withGhosts(world.directory, STAGING), ghost, world.guild.id);
    expect(standing).toBe("MEMBER");
  });

  it("allows a ghost on a team exactly what a raider on a team may do", async () => {
    const directory = withGhosts(world.directory, STAGING);
    const raider: Actor = { kind: "person", person: world.raider };
    for (const action of ACTIONS) {
      const targetFor = (person: { id: string }) =>
        action === "character.manageOwn" || action === "profile.manageOwn" || action === "audit.viewOwn"
          ? { personId: person.id }
          : { guildId: world.guild.id, teamId: world.teamA.id };
      const asGhost = await checkAccess(directory, ghost, action, targetFor((ghost as { person: { id: string } }).person));
      const asRaider = await checkAccess(directory, raider, action, targetFor(world.raider));
      expect(asGhost, action).toBe(asRaider);
    }
  });

  it("can't do any officer action", async () => {
    const directory = withGhosts(world.directory, STAGING);
    for (const action of ["join.decide", "roster.manage", "member.remove", "team.manage", "note.view", "ghosts.manage", "guild.settings"]) {
      expect(await checkAccess(directory, ghost, action, { guildId: world.guild.id, teamId: world.teamA.id }), action).toBe(false);
    }
  });

  it("is refused everything but its own data while the cache isn't ready", async () => {
    world.directory.setReady(SERVER, false);
    const directory = withGhosts(world.directory, STAGING);
    const person = (ghost as { person: { id: string } }).person;
    for (const action of SELF_ACTIONS) {
      const target = action === "membership.viewOwn" ? { guildId: world.guild.id } : { personId: person.id };
      expect(await checkAccess(directory, ghost, action, target), action).toBe(true);
    }
    for (const action of [...MEMBER_ACTIONS, "signup.own"]) {
      expect(await checkAccess(directory, ghost, action, { guildId: world.guild.id, teamId: world.teamA.id }), action).toBe(false);
    }
  });

  it("is a visitor once removed from the guild, like anyone who left", async () => {
    await prisma.guildMember.updateMany({ where: { personId: (ghost as { person: { id: string } }).person.id }, data: { status: "LEFT" } });
    const { standing } = await guildStanding(withGhosts(world.directory, STAGING), ghost, world.guild.id);
    expect(standing).toBe("VISITOR");
  });
});

describe("ghosts.manage", () => {
  it("is an officer action", async () => {
    const directory = withGhosts(world.directory, STAGING);
    const target = { guildId: world.guild.id, teamId: world.teamA.id };
    expect(await checkAccess(directory, world.asOfficer, "ghosts.manage", target)).toBe(true);
    expect(await checkAccess(directory, world.asMember, "ghosts.manage", target)).toBe(false);
  });
});
