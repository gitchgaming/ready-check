import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { NotAGhost, ghostToBe, ghostsAskToJoin, ghostsInServer } from "@ready-check/core/ghosts.js";
import { PENDING_PER_GUILD } from "@ready-check/core/joins.js";
import { makeGuild } from "../../../../../test/forever.js";
import { SERVER, STAGING, buildGhostWorld, type GhostWorld } from "./setup.js";

// QA for PR 73 (/ghosts be and /ghosts ask), the cases its own tests leave
// out: the guild's pending limit, a guild of another server, ids that
// aren't ghosts, and what the picker lists.

let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});

const ask = (count: number, guildId = world.guild.id, serverId = SERVER) =>
  ghostsAskToJoin(world.directory, world.asOfficer, { guildId, serverId, count, seed: "qa" }, STAGING);
const be = (ghostId?: string) => ghostToBe(world.directory, world.asOfficer, { serverId: SERVER, ghostId }, STAGING);

/** Fills the guild's queue to `n` pending ghost requests, straight in the database. */
async function fillQueue(n: number) {
  const people = Array.from({ length: n }, () => ({ id: randomUUID(), discordId: `ghost:${randomUUID()}`, displayName: "Filler", isTest: true }));
  await prisma.person.createMany({ data: people });
  await prisma.guildMember.createMany({
    data: people.map((p) => ({ guildId: world.guild.id, personId: p.id, status: "PENDING" as const, commitment: "EVERY_RAID" as const, requestedAt: new Date() })),
  });
}

const ghostCount = () => prisma.person.count({ where: { isTest: true } });

describe("QA: /ghosts ask", () => {
  it("stops at the guild's pending limit without failing", async () => {
    await fillQueue(PENDING_PER_GUILD - 2);
    const asked = await ask(5);
    expect(asked).toHaveLength(2);
    expect(await prisma.guildMember.count({ where: { guildId: world.guild.id, status: "PENDING" } })).toBe(PENDING_PER_GUILD);
  });

  // BUG: ghostsAskToJoin makes every ghost first, then stops asking at the
  // limit, so the rest are left with no guild row, out of reach of /ghosts
  // list and remove. Undecided: make them one at a time, or remove the rest.
  it.fails("makes no ghost that didn't ask when the queue is full", async () => {
    await fillQueue(PENDING_PER_GUILD - 2);
    const before = await ghostCount();
    const asked = await ask(5);
    // Every ghost it makes should be one that asked: a ghost with no guild
    // row is in no /ghosts list, so /ghosts remove can never clear it.
    expect(await ghostCount()).toBe(before + asked.length);
  });

  it("a full queue makes nobody ask", async () => {
    await fillQueue(PENDING_PER_GUILD);
    expect(await ask(3)).toHaveLength(0);
  });

  it("refuses a guild of another server, and leaves no ghosts behind", async () => {
    const elsewhere = await makeGuild({ serverId: "server-2", name: "Elsewhere" });
    const before = await ghostCount();
    await expect(ask(2, elsewhere.id)).rejects.toThrow();
    expect(await ghostCount()).toBe(before);
    expect(await prisma.guildMember.count({ where: { guildId: elsewhere.id } })).toBe(0);
  });

  it("gives each ghost a different character name", async () => {
    const asked = await ask(10);
    const names = await prisma.character.findMany({ where: { personId: { in: asked.map((p) => p.id) } }, select: { firstName: true, lastName: true } });
    expect(new Set(names.map((n) => `${n.firstName} ${n.lastName}`)).size).toBe(10);
  });
});

describe("QA: /ghosts be", () => {
  it("refuses a real person's id, even one in the guild", async () => {
    await expect(be(world.member.id)).rejects.toThrow(NotAGhost);
    await expect(be(world.officer.id)).rejects.toThrow(NotAGhost);
  });

  it("a fresh visitor is a new ghost every time", async () => {
    const a = await be();
    const b = await be();
    expect(a.id).not.toBe(b.id);
  });

  it("a ghost who asked can be picked, and one who withdrew or was declined too", async () => {
    const [ghost] = await ask(1);
    await prisma.guildMember.updateMany({ where: { personId: ghost!.id }, data: { status: "DECLINED" } });
    expect((await be(ghost!.id)).id).toBe(ghost!.id);
  });

  it("the picker lists only this server's live ghosts", async () => {
    const [kept, gone] = await ask(2);
    await prisma.person.update({ where: { id: gone!.id }, data: { forgottenAt: new Date() } });
    const elsewhere = await makeGuild({ serverId: "server-2", name: "Elsewhere" });
    const far = await prisma.person.create({ data: { discordId: `ghost:${randomUUID()}`, displayName: "Far", isTest: true } });
    await prisma.guildMember.create({ data: { guildId: elsewhere.id, personId: far.id, status: "PENDING", commitment: "EVERY_RAID", requestedAt: new Date() } });
    const listed = (await ghostsInServer(SERVER)).map((g) => g.id);
    expect(listed).toContain(kept!.id);
    expect(listed).not.toContain(gone!.id);
    expect(listed).not.toContain(far.id);
  });
});
