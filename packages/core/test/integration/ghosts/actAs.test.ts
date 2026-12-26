import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import {
  GHOST_VISITOR_NAME,
  GhostsNotAllowed,
  NotAGhost,
  addGhosts,
  ghostToBe,
  ghostsAskToJoin,
  ghostsInServer,
  removeGhosts,
  withGhosts,
} from "@ready-check/core/ghosts.js";
import { joinState } from "@ready-check/core/joins.js";
import { expectClaimsMatchMemberships } from "../../../../../test/forever.js";
import { NOT_ALLOWED, SERVER, STAGING, buildGhostWorld, ghostRowCount, realRows, type GhostWorld } from "./setup.js";

// Testing both sides of a workflow from one Discord account: /ghosts be
// (act as a ghost) and /ghosts ask (ghosts ask to join, for officers to
// review). Staging only, officers only, audited.

let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});

const be = (ghostId?: string, env = STAGING) => ghostToBe(world.directory, world.asOfficer, { serverId: SERVER, ghostId }, env);
const ask = (count: number, env = STAGING) =>
  ghostsAskToJoin(world.directory, world.asOfficer, { guildId: world.guild.id, serverId: SERVER, count, seed: "ask" }, env);

describe("/ghosts be", () => {
  it("makes a fresh ghost visitor who can ask to join, audited as the officer acting as them", async () => {
    const ghost = await be();
    expect(ghost).toMatchObject({ isTest: true, displayName: GHOST_VISITOR_NAME });
    expect(await prisma.guildMember.count({ where: { personId: ghost.id } })).toBe(0);
    expect(await prisma.character.count({ where: { personId: ghost.id } })).toBe(0);

    const state = await joinState(withGhosts(world.directory, STAGING), { kind: "person", person: ghost }, { guildId: world.guild.id, fromServerId: SERVER });
    expect(state.standing).toBe("VISITOR");

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "ghosts.actAs" } });
    expect(audit).toMatchObject({ actorPersonId: world.officer.id, guildId: world.guild.id, targetIds: [ghost.id] });
  });

  it("acts as a ghost already in one of the server's guilds", async () => {
    const [placed] = await addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40", count: 1 }, STAGING);
    expect((await be(placed.id)).id).toBe(placed.id);
  });

  it("refuses a real person, a forgotten ghost, a ghost from elsewhere and an id that isn't one", async () => {
    await expect(be(world.member.id)).rejects.toThrow(NotAGhost);
    await expect(be("not-a-uuid")).rejects.toThrow(NotAGhost);
    const fresh = await be(); // never in a guild here
    await expect(be(fresh.id)).rejects.toThrow(NotAGhost);
    const [placed] = await addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40", count: 1 }, STAGING);
    await prisma.person.update({ where: { id: placed.id }, data: { forgottenAt: new Date() } });
    await expect(be(placed.id)).rejects.toThrow(NotAGhost);
  });

  it("is for officers only, of any guild in the server", async () => {
    await expect(ghostToBe(world.directory, world.asMember, { serverId: SERVER }, STAGING)).rejects.toThrow(AccessDenied);
    await expect(ghostToBe(world.directory, world.asOfficer, { serverId: "elsewhere" }, STAGING)).rejects.toThrow(AccessDenied);
  });

  it("leaves no ghost behind: removing every ghost forgets this guild's visitors who never asked", async () => {
    const fresh = await be();
    const second = await ghostToBe(world.directory, world.asOfficer, { serverId: SERVER }, STAGING);
    const asked = await ask(1);
    expect(await removeGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id }, STAGING)).toBe(0);
    expect(await removeGhosts(world.directory, world.asOfficer, { guildId: world.guild.id }, STAGING)).toBe(3);
    for (const id of [fresh.id, second.id, asked[0].id]) {
      expect((await prisma.person.findUniqueOrThrow({ where: { id } })).forgottenAt).not.toBeNull();
    }
  });

  for (const [name, env] of Object.entries(NOT_ALLOWED)) {
    it(`refuses ${name} and writes nothing`, async () => {
      const before = await ghostRowCount();
      await expect(be(undefined, env)).rejects.toThrow(GhostsNotAllowed);
      expect(await ghostRowCount()).toEqual(before);
    });
  }
});

describe("/ghosts ask", () => {
  it("has new ghosts ask to join through E3's rules, each request their own", async () => {
    const real = await realRows();
    const asked = await ask(4);
    expect(asked).toHaveLength(4);

    const rows = await prisma.guildMember.findMany({ where: { guildId: world.guild.id, status: "PENDING" } });
    expect(rows.map((r) => r.personId).sort()).toEqual(asked.map((p) => p.id).sort());
    expect(rows.every((r) => r.status === "PENDING")).toBe(true);
    expect(rows.filter((r) => r.commitment === "WHEN_FREE")).toHaveLength(1);
    expect(rows.filter((r) => r.joinNote)).toHaveLength(2);
    for (const p of asked) expect(await prisma.character.count({ where: { personId: p.id, removedAt: null } })).toBe(1);

    const joins = await prisma.auditLog.findMany({ where: { action: "join.request" } });
    expect(joins.map((a) => a.actorPersonId).sort()).toEqual(asked.map((p) => p.id).sort());
    await expectClaimsMatchMemberships();
    expect(await realRows()).toEqual(real);
  });

  it("makes each ghost just before it asks, and stops cleanly when the guild is full", async () => {
    const { PENDING_PER_GUILD } = await import("@ready-check/core/joins.js");
    const ghosts = await ask(2);
    // Fill the guild up to one short of its limit with pending rows.
    const filler = await prisma.person.createManyAndReturn({
      data: Array.from({ length: PENDING_PER_GUILD - 3 }, (_, i) => ({ discordId: `9${String(i).padStart(17, "0")}`, displayName: `P${i}` })),
    });
    await prisma.guildMember.createMany({ data: filler.map((p) => ({ guildId: world.guild.id, personId: p.id, status: "PENDING" as const, requestedAt: new Date() })) });
    const before = await prisma.person.count({ where: { isTest: true } });
    const more = await ask(5);
    expect(more).toHaveLength(1);
    expect(await prisma.person.count({ where: { isTest: true } })).toBe(before + 1);
    expect(ghosts).toHaveLength(2);
  });

  it("shows them in the /ghosts be picker as asked to join", async () => {
    const [first] = await ask(1);
    const listed = await ghostsInServer(SERVER);
    expect(listed).toEqual([expect.objectContaining({ id: first.id, memberships: [{ guildName: "Guild", status: "PENDING" }] })]);
  });

  it("is for officers only, and refuses outside staging", async () => {
    await expect(ghostsAskToJoin(world.directory, world.asMember, { guildId: world.guild.id, serverId: SERVER, count: 1 }, STAGING)).rejects.toThrow(AccessDenied);
    for (const env of Object.values(NOT_ALLOWED)) await expect(ask(1, env)).rejects.toThrow(GhostsNotAllowed);
    await expect(ask(51)).rejects.toThrow(RangeError);
  });
});
