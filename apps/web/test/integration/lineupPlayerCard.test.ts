// The Lineup page's player card (the owner, 2027-01-02) reads the player page's answer by membership,
// with the Lineup's team (`?team=`) choosing which of their places it shows. Officers only: a raider,
// even with raiders on the site, never reads it, so the officer note never reaches them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { createSession, personForDiscordUser } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, MEMBER, World } from "../../src/testing/world.js";

const world = new World();
let seeded: Seeded;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-07T18:00:00Z"));
  world.reset();
  vi.stubEnv("DATABASE_URL", "postgresql://app@localhost:5432/ready_check_test");
  seeded = await resetAndSeed(world.directory());
  vi.unstubAllEnvs();
  setFeatures({ raidersOnSite: true });
  await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: true } });
});
afterEach(() => {
  setFeatures();
  vi.useRealTimers();
});

const call = async (method: string, path: string, body: unknown, personId: string): Promise<[number, any]> => {
  const site = createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
  const res = await site.request(path, {
    method,
    headers: { cookie: `__Host-rc_session=${(await createSession(personId)).token}`, origin: "http://localhost", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return [res.status, await res.json().catch(() => ({}))];
};

/** Someone with live places on two of the main guild's teams, and their membership. */
async function onTwoTeams() {
  const places = await prisma.teamMember.findMany({ where: { endedAt: null, team: { guildId: seeded.guildIds.main, removedAt: null } }, select: { id: true, personId: true, teamId: true, addedAt: true } });
  const by = new Map<string, typeof places>();
  for (const p of places) by.set(p.personId, [...(by.get(p.personId) ?? []), p]);
  const two = [...by.values()].find((ps) => new Set(ps.map((p) => p.teamId)).size >= 2);
  if (!two) return null;
  const member = await prisma.guildMember.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, personId: two[0]!.personId } });
  return { member, places: [...two].sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime() || a.id.localeCompare(b.id)) };
}

it("shows the place on the Lineup's team, and falls back to their first place for a team that isn't one of theirs", async () => {
  const them = await onTwoTeams();
  expect(them, "the seed has someone on two teams").not.toBeNull();
  const { member, places } = them!;
  for (const place of places) {
    const [status, body] = await call("GET", `/api/members/${member.id}/player?team=${place.teamId}`, undefined, seeded.personIds.officer);
    expect(status).toBe(200);
    expect(body.teamMemberId).toBe(place.id);
    expect(body.team.id).toBe(place.teamId);
  }
  for (const team of ["junk", "00000000-0000-0000-0000-000000000000", "7d3f7c1e-0b55-4c2e-9a8a-3f6e2b1d9c44"]) {
    const [status, body] = await call("GET", `/api/members/${member.id}/player?team=${team}`, undefined, seeded.personIds.officer);
    expect(status, team).toBe(200);
    expect(body.teamMemberId, team).toBe(places[0]!.id);
  }
});

it("gives an officer the note and the attendance card, and a raider nothing, even about themselves", async () => {
  const them = await onTwoTeams();
  const { member, places } = them!;
  const words = "Brings world buffs every week";
  expect((await call("PUT", `/api/places/${places[0]!.id}/note`, { text: words }, seeded.personIds.officer))[0]).toBe(200);
  const [status, body] = await call("GET", `/api/members/${member.id}/player?team=${places[0]!.teamId}`, undefined, seeded.personIds.officer);
  expect(status).toBe(200);
  expect(body.note.text).toBe(words);
  expect(body.attendance).toBeDefined();

  const raider = (await personForDiscordUser({ id: MEMBER.discordId, username: MEMBER.name, globalName: MEMBER.name })).id;
  const own = await prisma.guildMember.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, personId: raider } });
  for (const id of [member.id, own.id]) {
    const [refused, answer] = await call("GET", `/api/members/${id}/player?team=${places[0]!.teamId}`, undefined, raider);
    expect(refused).toBe(403);
    expect(JSON.stringify(answer)).not.toContain(words);
  }
});
