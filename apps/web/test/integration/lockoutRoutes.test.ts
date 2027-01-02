// Lockout planning, step 3: the results, Move, Close and Edit night routes,
// what each refusal answers, and that a Raider can only read.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { lockoutUnderWay, resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, World } from "../../src/testing/world.js";

const world = new World();
let seeded: Seeded;
let raider: string;
let past: { id: string };
let next: { id: string };
let hyjal: { id: string };
let barrow: { id: string };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-07T18:00:00Z"));
  world.reset();
  vi.stubEnv("DATABASE_URL", "postgresql://app@localhost:5432/ready_check_test");
  seeded = await resetAndSeed(world.directory());
  vi.unstubAllEnvs();
  await lockoutUnderWay(world.directory());
  const teamId = (await prisma.team.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, name: "Main Raid" } })).id;
  past = await prisma.raidNight.findFirstOrThrow({ where: { teamId, startsAt: { lt: new Date() } }, orderBy: { startsAt: "desc" } });
  next = await prisma.raidNight.findFirstOrThrow({ where: { teamId, startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" } });
  hyjal = await prisma.raid.findFirstOrThrow({ where: { raidNightId: past.id, instance: "HYJAL" } });
  barrow = await prisma.raid.findFirstOrThrow({ where: { raidNightId: next.id } });
  raider = (await prisma.teamMember.findFirstOrThrow({ where: { teamId, type: "RAIDER", endedAt: null, person: { discordId: { startsWith: "92000000000000" } } } })).personId;
  setFeatures({ raidersOnSite: true });
  await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: true } });
});
afterEach(() => {
  setFeatures();
  vi.useRealTimers();
});

const call = async (method: string, path: string, body?: unknown, personId = seeded.personIds.officer) => {
  const site = createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
  const res = await site.request(path, {
    method,
    headers: { cookie: `__Host-rc_session=${(await createSession(personId)).token}`, origin: "http://localhost", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return [res.status, json.error ?? null];
};
const raid = (id: string) => prisma.raid.findUniqueOrThrow({ where: { id } });

it("saves a result, which moves the raid on, and refuses one that isn't a count", async () => {
  expect(await call("PUT", `/api/dated-raids/${hyjal.id}/result`, { raidNightId: past.id, bossesDown: 9 })).toEqual([200, null]);
  expect((await raid(hyjal.id)).raidNightId).toBe(next.id);
  for (const bossesDown of [14, -1, "9", 1.5]) expect((await call("PUT", `/api/dated-raids/${hyjal.id}/result`, { raidNightId: past.id, bossesDown }))[0], String(bossesDown)).toBeGreaterThanOrEqual(400);
  // A night of another raid's, or no night at all.
  expect((await call("PUT", `/api/dated-raids/${barrow.id}/result`, { raidNightId: past.id, bossesDown: 1 }))[0]).toBeGreaterThanOrEqual(400);
  expect((await call("PUT", `/api/dated-raids/${hyjal.id}/result`, { bossesDown: 1 }))[0]).toBeGreaterThanOrEqual(400);
});

it("moves a raid to a night and to a new one, and refuses junk", async () => {
  expect(await call("POST", `/api/dated-raids/${hyjal.id}/move`, { toNightId: next.id })).toEqual([200, null]);
  expect((await raid(hyjal.id)).raidNightId).toBe(next.id);
  expect(await call("POST", `/api/dated-raids/${hyjal.id}/move`, { newNight: { kind: "OFF_NIGHT", date: "2027-01-08", hour: 20, minute: 0, lengthMinutes: 120 } })).toEqual([200, null]);
  const night = await prisma.raidNight.findUniqueOrThrow({ where: { id: (await raid(hyjal.id)).raidNightId } });
  expect(night).toMatchObject({ kind: "OFF_NIGHT", lengthMinutes: 120, startsAt: new Date("2027-01-09T02:00:00Z") });
  for (const body of [{}, { newNight: [] }, { newNight: "x" }, { newNight: {} }, { toNightId: 3 }]) {
    const [status] = await call("POST", `/api/dated-raids/${hyjal.id}/move`, body);
    expect(status, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
    expect(status, JSON.stringify(body)).toBeLessThan(500);
  }
  expect((await raid(hyjal.id)).raidNightId).toBe(night.id);
});

it("closes and reopens a raid, makes a night Optional, and no longer cancels one raid", async () => {
  expect(await call("POST", `/api/dated-raids/${barrow.id}/close`)).toEqual([200, null]);
  expect((await raid(barrow.id)).closedAt).not.toBeNull();
  expect(await call("POST", `/api/dated-raids/${barrow.id}/reopen`)).toEqual([200, null]);
  expect((await raid(barrow.id)).closedAt).toBeNull();
  expect(await call("PATCH", `/api/raid-nights/${next.id}`, { kind: "OFF_NIGHT" })).toEqual([200, null]);
  expect(await prisma.raidNight.findUniqueOrThrow({ where: { id: next.id } })).toMatchObject({ kind: "OFF_NIGHT" });
  expect((await call("PATCH", `/api/raid-nights/${next.id}`, { kind: "NOPE" }))[0]).toBe(400);
  expect((await call("POST", `/api/dated-raids/${barrow.id}/cancel`))[0]).toBe(404);
});

it("a Raider reads the results and changes nothing", async () => {
  await call("PUT", `/api/dated-raids/${hyjal.id}/result`, { raidNightId: past.id, bossesDown: 9 });
  const before = await prisma.raid.findMany({ orderBy: { id: "asc" } });
  expect((await call("GET", `/api/raid-nights/${past.id}`, undefined, raider))[0]).toBe(200);
  for (const [method, path, body] of [
    ["PUT", `/api/dated-raids/${hyjal.id}/result`, { raidNightId: past.id, bossesDown: 13 }],
    ["POST", `/api/dated-raids/${hyjal.id}/move`, { toNightId: past.id }],
    ["POST", `/api/dated-raids/${barrow.id}/close`, {}],
    ["POST", `/api/dated-raids/${barrow.id}/reopen`, {}],
    ["PATCH", `/api/raid-nights/${next.id}`, { kind: "OFF_NIGHT" }],
  ] as const) expect((await call(method, path, body, raider))[0], path).toBe(403);
  expect(await prisma.raid.findMany({ orderBy: { id: "asc" } })).toEqual(before);
});

it("Past: pages back by lockout, and the guild hears about no-shows", async () => {
  const teamId = (await prisma.raidNight.findUniqueOrThrow({ where: { id: past.id } })).teamId;
  const read = async (personId: string) => {
    const site = createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
    const res = await site.request(`/api/teams/${teamId}/past`, { headers: { cookie: `__Host-rc_session=${(await createSession(personId)).token}` } });
    expect(res.status).toBe(200);
    return res.text();
  };
  const officers = await read(seeded.personIds.officer);
  expect(JSON.parse(officers)).toMatchObject({ weeks: [{ nights: [{ noShows: 0 }, { noShows: 0 }] }, {}], older: 0 });
  // The owner, 2027-01-02: attendance is the guild's to see, so a raider hears about no-shows too.
  expect(JSON.parse(await read(raider))).toMatchObject({ weeks: [{ nights: [{ noShows: 0 }, { noShows: 0 }] }, {}], older: 0 });
  expect((await call("GET", `/api/teams/${teamId}/schedule`, undefined, raider))[0]).toBe(200);
});

it("moves a weekly raid's usual night, officers only", async () => {
  const weekly = await prisma.teamRaid.findFirstOrThrow({ where: { instance: "ONY", team: { name: "Main Raid" } } });
  const to = await prisma.teamNight.findFirstOrThrow({ where: { teamId: weekly.teamId, id: { not: weekly.teamNightId }, removedAt: null } });
  expect((await call("POST", `/api/raids/${weekly.id}/move`, { toTeamNightId: to.id }, raider))[0]).toBe(403);
  expect((await call("POST", `/api/raids/${weekly.id}/move`, { toTeamNightId: "nope" }))[0]).toBeGreaterThanOrEqual(400);
  expect(await call("POST", `/api/raids/${weekly.id}/move`, { toTeamNightId: to.id })).toEqual([200, null]);
  expect((await prisma.teamRaid.findUniqueOrThrow({ where: { id: weekly.id } })).teamNightId).toBe(to.id);
});
