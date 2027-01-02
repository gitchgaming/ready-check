// Officers and a guild's Freelancers through the site's door: signing them up,
// Bring in from the bench, Take attendance, their player page and its note.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { freelancerWhere } from "@ready-check/core/nightRoster.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { lockoutUnderWay, resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, World } from "../../src/testing/world.js";

const world = new World();
let seeded: Seeded;
let night: string;
let member: { id: string; personId: string };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-07T18:00:00Z"));
  world.reset();
  vi.stubEnv("DATABASE_URL", "postgresql://app@localhost:5432/ready_check_test");
  seeded = await resetAndSeed(world.directory());
  vi.unstubAllEnvs();
  await lockoutUnderWay(world.directory());
  const team = await prisma.team.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, name: "Main Raid" } });
  night = (await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, kind: "MANDATORY", startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" } })).id;
  member = await prisma.guildMember.findFirstOrThrow({ where: { AND: [freelancerWhere(seeded.guildIds.main), { person: { discordId: { startsWith: "92000000000000" } } }] }, orderBy: { requestedAt: "asc" } });
});
afterEach(() => vi.useRealTimers());

const call = async (method: string, path: string, body?: unknown, personId = seeded.personIds.officer): Promise<[number, any]> => {
  const site = createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
  const res = await site.request(path, {
    method,
    headers: { cookie: `__Host-rc_session=${(await createSession(personId)).token}`, origin: "http://localhost", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return [res.status, await res.json().catch(() => ({}))];
};
const onNight = () => `/api/raid-nights/${night}/members/${member.id}`;
const page = async () => (await call("GET", `/api/raid-nights/${night}`))[1];
const them = async () => (await page()).people.find((p: { memberId: string | null }) => p.memberId === member.id);

it("signs a Freelancer up to the bench, brings them in and sends them back, with the counts to match", async () => {
  const before = (await page()).night.counts;
  expect(await them()).toBeUndefined();
  expect((await call("PUT", onNight(), { in: true }))[0]).toBe(409);
  expect((await call("PUT", onNight(), { signedUp: true }))[0]).toBe(200);
  expect(await them()).toMatchObject({ type: "FREE_LANCER", teamMemberId: null, broughtIn: false });
  expect((await page()).night.counts).toMatchObject({ in: before.in, bench: before.bench + 1 });
  expect((await call("PUT", onNight(), { in: true }))[0]).toBe(200);
  expect(await them()).toMatchObject({ broughtIn: true });
  expect((await page()).night.counts).toMatchObject({ in: before.in + 1, bench: before.bench });
  expect((await call("PUT", onNight(), { in: false }))[0]).toBe(200);
  expect(await them()).toMatchObject({ broughtIn: false });
  expect((await call("PUT", onNight(), { signedUp: false }))[0]).toBe(200);
  expect(await them()).toBeUndefined();
});

it("refuses junk with a 400, an id that isn't one, another guild's member and the signed out", async () => {
  for (const body of [{}, { in: "yes" }, { signedUp: 1 }]) expect((await call("PUT", onNight(), body))[0], JSON.stringify(body)).toBe(400);
  const elsewhere = await prisma.guildMember.create({ data: { guildId: seeded.guildIds.second, personId: member.personId, status: "APPROVED", commitment: "WHEN_FREE" } });
  for (const id of ["nope", "00000000-0000-4000-8000-000000000001", elsewhere.id]) {
    expect((await call("PUT", `/api/raid-nights/${night}/members/${id}`, { signedUp: true }))[0], id).toBe(403);
    expect((await call("GET", `/api/members/${id}/player`))[0], id).toBeGreaterThanOrEqual(403);
  }
  const site = createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
  expect((await site.request(onNight(), { method: "PUT", headers: { origin: "http://localhost" }, body: "{}" })).status).toBe(401);
});

it("someone on the team is named by their place, never their membership", async () => {
  const place = await prisma.teamMember.findFirstOrThrow({ where: { team: { guildId: seeded.guildIds.main, name: "Main Raid" }, type: "RAIDER", endedAt: null } });
  const row = await prisma.guildMember.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, personId: place.personId } });
  const [status, body] = await call("PUT", `/api/raid-nights/${night}/members/${row.id}`, { signedUp: true });
  expect([status, body.error]).toEqual([409, "not_freelancer"]);
});

it("after the night, marks one who was brought in, never one left on the bench, and shows it on their player page", async () => {
  await call("PUT", onNight(), { signedUp: true });
  const start = (await prisma.raidNight.findUniqueOrThrow({ where: { id: night } })).startsAt;
  vi.setSystemTime(start.getTime() + 3_600_000);
  expect((await call("PUT", `${onNight()}/mark`, { mark: "NO_SHOW" }))[0]).toBeGreaterThanOrEqual(400);
  vi.setSystemTime(start.getTime() - 3_600_000);
  await call("PUT", onNight(), { in: true });
  vi.setSystemTime(start.getTime() + 3_600_000);
  expect((await call("PUT", `${onNight()}/mark`, { mark: "NO_SHOW" }))[1]).toEqual({ ok: true, mark: "NO_SHOW", before: "THERE" });
  expect((await call("PUT", `${onNight()}/mark`, { mark: "EXCUSED" }))[0]).toBeGreaterThanOrEqual(400);
  expect((await page()).marks[member.id]).toBe("NO_SHOW");
  const [, player] = await call("GET", `/api/members/${member.id}/player`);
  expect(JSON.stringify(player.signUps)).toContain("NO_SHOW");
});

it("opens a Freelancer's player page, and keeps the note on their character with its words only in AuditText", async () => {
  const [status, body] = await call("GET", `/api/members/${member.id}/player`);
  expect(status).toBe(200);
  expect(body).toMatchObject({ type: "FREE_LANCER", teamMemberId: null });
  const words = "Great healer, back in March";
  expect((await call("PUT", `/api/members/${member.id}/note`, { text: words }))[0]).toBe(200);
  expect(JSON.stringify((await call("GET", `/api/members/${member.id}/player`))[1])).toContain(words);
  const rows = await prisma.auditLog.findMany({ where: { action: { startsWith: "note" } } });
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain("Great healer");
});
