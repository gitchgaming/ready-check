import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import { addGhosts, removeGhosts } from "@ready-check/core/ghosts.js";
import { expectClaimsMatchMemberships, makeForeverTeam, makeGuildRole } from "../../../../../test/forever.js";
import { OFFICER_ROLE, STAGING, buildGhostWorld, ghostsOn, realRows, type GhostWorld } from "./setup.js";

// C6 task 5: removing ghosts ends their places and forgets them, the same
// path as a real "forget me", so audit entries still point at rows that
// exist. It never touches a real person.

let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});

const add = (teamId: string, count: number, seed = "remove") =>
  addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId, preset: "alts", count, seed }, STAGING);
const remove = (teamId?: string) => removeGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId }, STAGING);

describe("removing a team's ghosts", () => {
  it("ends their places, leaves the guild and forgets them, and returns how many", async () => {
    const onA = await add(world.teamA.id, 4);
    const onB = await add(world.teamB.id, 3, "other");
    await expectClaimsMatchMemberships();

    expect(await remove(world.teamA.id)).toBe(4);
    await expectClaimsMatchMemberships();

    for (const person of onA) {
      const memberships = await prisma.teamMember.findMany({ where: { personId: person.id }, include: { characters: true } });
      expect(memberships.length).toBeGreaterThan(0);
      for (const m of memberships) {
        expect(m.endedAt, "team place ended").not.toBeNull();
        for (const rc of m.characters) expect(rc.endedAt, "roster character ended").not.toBeNull();
      }
      const membership = await prisma.guildMember.findUniqueOrThrow({
        where: { guildId_personId: { guildId: world.guild.id, personId: person.id } },
      });
      expect(membership.status).toBe("LEFT");
      expect(membership.leftAt).not.toBeNull();
      const row = await prisma.person.findUniqueOrThrow({ where: { id: person.id } });
      expect(row.forgottenAt).not.toBeNull();
      expect(row.isTest).toBe(true);
    }
    // Team B's ghosts stay.
    expect((await ghostsOn(world.teamB.id)).map((m) => m.personId).sort()).toEqual(onB.map((p) => p.id).sort());
  });
});

describe("removing a guild's ghosts", () => {
  it("removes them from every team", async () => {
    await add(world.teamA.id, 3);
    await add(world.teamB.id, 2, "other");
    expect(await remove()).toBe(5);
    expect(await ghostsOn(world.teamA.id)).toEqual([]);
    expect(await ghostsOn(world.teamB.id)).toEqual([]);
  });

  it("leaves another guild's ghosts alone", async () => {
    // The officer is an officer of the other guild too, through the same role.
    await makeGuildRole(world.otherGuild, world.officer, { roleId: OFFICER_ROLE, level: "OFFICER" });
    const otherTeam = await makeForeverTeam(world.otherGuild, { name: "Elsewhere" });
    await addGhosts(world.directory, world.asOfficer, { guildId: world.otherGuild.id, teamId: otherTeam.id, preset: "full40", count: 2 }, STAGING);
    await add(world.teamA.id, 2);

    expect(await remove()).toBe(2);
    expect(await ghostsOn(otherTeam.id)).toHaveLength(2);
    const stillMembers = await prisma.guildMember.count({ where: { guildId: world.otherGuild.id, status: "APPROVED", person: { isTest: true } } });
    expect(stillMembers).toBe(2);
  });

  it("does nothing the second time", async () => {
    await add(world.teamA.id, 2);
    await remove();
    expect(await remove()).toBe(0);
  });
});

describe("removal and real people", () => {
  it("never touches a real person's rows, even one on the same team", async () => {
    await add(world.teamA.id, 5);
    const before = await realRows();
    await remove(world.teamA.id);
    await remove();
    expect(await realRows()).toEqual(before);
  });
});

describe("removal and names", () => {
  it("frees the names, so the same seed makes the same pool again", async () => {
    await add(world.teamA.id, 4, "again");
    const names = async () =>
      (await ghostsOn(world.teamA.id)).flatMap((m) => m.characters.map((rc) => `${rc.character.firstName} ${rc.character.lastName}`)).sort();
    const first = await names();
    await remove();
    await add(world.teamA.id, 4, "again");
    expect(await names()).toEqual(first);
  });
});

describe("removal's audit entry", () => {
  it("is one entry by the officer listing the people removed", async () => {
    const people = await add(world.teamA.id, 3);
    await remove();
    const entries = await prisma.auditLog.findMany({ where: { action: "ghosts.remove" } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actor: "PERSON", actorPersonId: world.officer.id, guildId: world.guild.id });
    expect([...entries[0].targetIds].sort()).toEqual(people.map((p) => p.id).sort());
  });

  it("points at rows that still exist", async () => {
    const people = await add(world.teamA.id, 2);
    await remove();
    expect(await prisma.person.count({ where: { id: { in: people.map((p) => p.id) } } })).toBe(2);
  });
});

describe("removal access", () => {
  it("is for officers: a member is refused, and nothing changes", async () => {
    await add(world.teamA.id, 2);
    const before = await prisma.teamMember.findMany({ orderBy: { id: "asc" } });
    await expect(
      removeGhosts(world.directory, world.asMember, { guildId: world.guild.id }, STAGING),
    ).rejects.toBeInstanceOf(AccessDenied);
    expect(await prisma.teamMember.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  });
});
