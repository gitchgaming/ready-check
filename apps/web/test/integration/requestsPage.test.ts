// E6.3: what the requests page reads beyond QA's route tests: the menu's
// waiting count, and each card's names from the member cache.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, PEOPLE, SERVER, World, type Who } from "../../src/testing/world.js";

const world = new World();
let seeded: Seeded;

beforeEach(async () => {
  world.reset();
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
  Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: "postgresql://app@localhost:5432/ready_check_test" });
  try {
    seeded = await resetAndSeed(world.directory());
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});

const site = () => createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
const cookie = async (who: Who) => {
  const person = await prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE[who].discordId } });
  return `__Host-rc_session=${(await createSession(person.id)).token}`;
};
const getJson = async (path: string, who: Who) => (await (await site().request(path, { headers: { cookie: await cookie(who) } })).json()) as Record<string, any>;

describe("the menu", () => {
  it("counts the requests waiting in the guilds the person may decide for", async () => {
    const pending = await prisma.guildMember.count({ where: { guildId: seeded.guildIds.main, status: "PENDING" } });
    expect(pending).toBe(6);
    expect((await getJson("/api/session", "officer")).waiting).toBe(6);
  });

  it("offers no Requests page, and no count, to the owner, who isn't an officer", async () => {
    const body = await getJson("/api/session", "owner");
    expect(body.pages).not.toContain("requests");
    expect(body.waiting).toBe(0);
  });

  it("drops by one when a request is declined", async () => {
    const [first] = (await getJson(`/api/guilds/${seeded.guildIds.main}/requests`, "officer")).waiting;
    const res = await site().request(`/api/requests/${first.memberId}/decline`, {
      method: "POST",
      headers: { origin: "http://localhost", "content-type": "application/json", cookie: await cookie("officer") },
      body: JSON.stringify({ requestedAt: first.requestedAtMs, askAgain: "week" }),
    });
    expect(res.status).toBe(200);
    expect((await getJson("/api/session", "officer")).waiting).toBe(5);
  });
});

describe("a card's names", () => {
  it("come from the member cache, and no Discord id reaches the page", async () => {
    const body = await getJson(`/api/guilds/${seeded.guildIds.main}/requests`, "officer");
    const raw = JSON.stringify(body);
    for (const card of body.waiting) {
      expect(card).not.toHaveProperty("discordId");
      expect(card).not.toHaveProperty("personId");
      expect(card.member === null || typeof card.member.displayName === "string").toBe(true);
    }
    const people = await prisma.person.findMany({ where: { guildMembers: { some: { guildId: seeded.guildIds.main, status: "PENDING" } } } });
    for (const p of people) expect(raw).not.toContain(p.discordId);
    expect(body.guild).toMatchObject({ id: seeded.guildIds.main, timezone: expect.any(String) });
  });

  it("is null for someone the cache doesn't have", async () => {
    const body = await getJson(`/api/guilds/${seeded.guildIds.main}/requests`, "officer");
    const first = body.waiting[0];
    const person = await prisma.guildMember.findUniqueOrThrow({ where: { id: first.memberId }, select: { person: { select: { discordId: true } } } });
    world.current.leave(SERVER.main, person.person.discordId);
    const again = (await getJson(`/api/guilds/${seeded.guildIds.main}/requests`, "officer")).waiting[0];
    expect(again.member).toBeNull();
  });
});
