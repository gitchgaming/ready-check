// QA for E6.1 (site): the two roster routes and /api/session's pages,
// against the browser tests' world with the E5 seed. Goes in
// apps/web/test/integration/. Written against main before the build.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { ROUTE_ACTIONS } from "../../src/access.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, PEOPLE, SERVER, World, seedDiscordId, type Who } from "../../src/testing/world.js";
import { SEED_PLAN } from "@ready-check/core/seedPool.js";

const world = new World();
let seeded: Seeded;
let mainRaid: string;
let altRaid: string;

beforeEach(async () => {
  world.reset();
  // The seed reads process.env for its guard; the real check is the connection's own database name.
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
  Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: "postgresql://app@localhost:5432/ready_check_test" });
  try {
    seeded = await resetAndSeed(world.directory());
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
  const teams = await prisma.team.findMany({ where: { guildId: seeded.guildIds.main }, orderBy: { createdAt: "asc" } });
  mainRaid = teams.find((t) => t.name === "Main Raid")!.id;
  altRaid = teams.find((t) => t.name === "Alt Raid")!.id;
});

const site = () => createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
const cookie = async (who: Who | string) => {
  const discordId = who in PEOPLE ? PEOPLE[who as Who].discordId : who;
  const person = await prisma.person.findUniqueOrThrow({ where: { discordId } });
  return { cookie: `__Host-rc_session=${(await createSession(person.id)).token}` };
};
const get = async (path: string, who?: Who | string) => site().request(path, who ? { headers: await cookie(who) } : {});
const json = async (res: Response) => (await res.json()) as Record<string, any>;

/** An approved, seeded raider with no mapped role: site.enter refuses them. */
const seededRaider = () => seedDiscordId(SEED_PLAN.find((p) => !p.leftDiscord && p.status === "APPROVED")!.key);

const routes = () => [`/api/guilds/${seeded.guildIds.main}/teams`, `/api/teams/${mainRaid}/roster`];

describe("the routes are in the table with roster.view", () => {
  it("both", () => {
    expect(ROUTE_ACTIONS["GET /api/guilds/:guildId/teams"]).toBe("roster.view");
    expect(ROUTE_ACTIONS["GET /api/teams/:teamId/roster"]).toBe("roster.view");
  });
});

describe("refusals", () => {
  it("401 signed out", async () => {
    for (const path of routes()) expect((await get(path)).status, path).toBe(401);
  });

  it("403 for a raider (site.enter refuses them)", async () => {
    for (const path of routes()) expect((await get(path, seededRaider())).status, path).toBe(403);
  });

  it("403 not_allowed for the second guild's leader on the main guild", async () => {
    for (const path of routes()) {
      const res = await get(path, "secondLeader");
      expect(res.status, path).toBe(403);
      expect(await json(res)).toMatchObject({ error: "not_allowed" });
    }
  });

  it("403, never 500, for a non-UUID id", async () => {
    for (const path of ["/api/guilds/nope/teams", "/api/teams/nope/roster", "/api/teams/%27%3B--/roster"]) {
      expect((await get(path, "officer")).status, path).toBe(403);
    }
  });

  it("403 for an unknown team id (nil-UUID path), not 404 or 500", async () => {
    expect((await get("/api/teams/00000000-0000-4000-8000-00000000abcd/roster", "officer")).status).toBe(403);
  });

  it("404 team_removed for a removed team", async () => {
    await prisma.team.update({ where: { id: altRaid }, data: { removedAt: new Date() } });
    const res = await get(`/api/teams/${altRaid}/roster`, "officer");
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: "team_removed" });
  });

  it("a removed team drops out of the team list", async () => {
    await prisma.team.update({ where: { id: altRaid }, data: { removedAt: new Date() } });
    const body = await json(await get(`/api/guilds/${seeded.guildIds.main}/teams`, "officer"));
    expect(body.teams.map((t: any) => t.id)).toEqual([mainRaid]);
  });

  it("403 for a team in a server that isn't listed", async () => {
    const guild = await prisma.guild.create({ data: { serverId: SERVER.unlisted, name: "Hidden", timezone: "UTC" } });
    const team = await prisma.team.create({ data: { guildId: guild.id, name: "Secret", nameKey: "secret" } });
    expect((await get(`/api/teams/${team.id}/roster`, "owner")).status).toBe(403);
    expect((await get(`/api/guilds/${guild.id}/teams`, "owner")).status).toBe(403);
  });
});

describe("against the E5 seed", () => {
  it("lists the main guild's live teams in creation order with their counts", async () => {
    const res = await get(`/api/guilds/${seeded.guildIds.main}/teams`, "officer");
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.guild).toEqual({ id: seeded.guildIds.main, name: "Test Guild" });
    expect(body.teams.map((t: any) => [t.name, t.counts])).toEqual([
      // Feature 3 (adjusted): 7 guild Freelancers, less anyone placed on the team.
      ["Main Raid", { raiders: 34, trials: 5, freelancers: 6 }],
      ["Alt Raid", { raiders: 8, trials: 1, freelancers: 4 }],
    ]);
  });

  it.each([["Main Raid", 34, 5, 6], ["Alt Raid", 8, 1, 4]] as const)("%s: counts, groups in order, A to Z by main", async (name, r, t, f) => {
    const id = name === "Main Raid" ? mainRaid : altRaid;
    const res = await get(`/api/teams/${id}/roster`, "leader");
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.team).toMatchObject({ id, name, guildId: seeded.guildIds.main, counts: { raiders: r, trials: t, freelancers: f } });
    const types = body.roster.map((e: any) => e.type);
    expect(types).toEqual([...Array(r).fill("RAIDER"), ...Array(t).fill("TRIAL"), ...Array(f).fill("FREE_LANCER")]);
    for (const type of ["RAIDER", "TRIAL", "FREE_LANCER"]) {
      const mains = body.roster.filter((e: any) => e.type === type).map((e: any) => {
        // A guild Freelancer is headed by their oldest character (feature 3).
        const m = e.characters.find((c: any) => c.isMain) ?? e.characters[0];
        return `${m.firstName} ${m.lastName}`;
      });
      expect(mains).toEqual([...mains].sort((a, b) => a.localeCompare(b, "en")));
    }
  });

  it("sends dates as ISO strings, a boolean reviewDue, and no Discord ids", async () => {
    const res = await get(`/api/teams/${mainRaid}/roster`, "officer");
    const raw = await res.clone().text();
    const body = await json(res);
    for (const e of body.roster) {
      expect(e.addedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      expect(typeof e.reviewDue).toBe("boolean");
      if (e.type === "TRIAL" && e.reviewBy !== null) expect(e.reviewBy).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      if (e.type !== "TRIAL") expect(e.reviewDue).toBe(false);
    }
    expect(body.roster.some((e: any) => e.reviewDue)).toBe(true); // the seed has an overdue Trial
    expect(raw).not.toMatch(/\b9\d{17}\b/);
    expect(raw).not.toMatch(/joinNote|officerNote|note"/i);
  });

  it("the staging route is gone everywhere", async () => {
    expect((await get("/api/staging/roster", "officer")).status).toBe(404);
  });
});

describe("/api/session pages", () => {
  const pages = async (who: Who) => (await json(await get("/api/session", who))).pages;

  it("the owner, who isn't an officer, gets home and setup", async () => {
    expect(await pages("owner")).toEqual(["home", "setup", "me"]);
  });
  it("an officer gets home, roster, requests (E6.3) and setup", async () => {
    expect(await pages("officer")).toEqual(["home", "schedule", "roster", "requests", "setup", "me"]);
  });
  it("the second guild's leader gets home, roster, requests and setup", async () => {
    expect(await pages("secondLeader")).toEqual(["home", "schedule", "roster", "requests", "setup", "me"]);
  });
  it("menu order is always home, schedule, roster, requests, setup, me", async () => {
    expect(await pages("leader")).toEqual(["home", "schedule", "roster", "requests", "setup", "me"]);
  });
});
