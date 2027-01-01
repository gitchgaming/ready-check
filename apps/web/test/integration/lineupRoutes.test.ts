// The lineup builder's routes: the sheet and saving it are officers' only,
// and a raider reads only the published raid, never a draft, a Discord id, a
// person's id, who saved it, or anyone's attendance.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { createSession } from "@ready-check/core/sessions.js";
import { addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { createSite } from "../../src/app.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, PEOPLE, World } from "../../src/testing/world.js";

const world = new World();
let seeded: Seeded;
let mainRaid: string;
let night: string;
let ony: string;
let raider: { personId: string; memberId: string; discordId: string };
let officer: string;

beforeEach(async () => {
  world.reset();
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
  Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: "postgresql://app@localhost:5432/ready_check_test" });
  try {
    seeded = await resetAndSeed(world.directory());
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
  mainRaid = (await prisma.team.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, name: "Main Raid" } })).id;
  const place = await prisma.teamMember.findFirstOrThrow({
    where: { teamId: mainRaid, type: "RAIDER", endedAt: null, person: { discordId: { startsWith: "92000000000000" } } },
    include: { person: true },
    orderBy: { addedAt: "asc" },
  });
  const member = await prisma.guildMember.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, personId: place.personId } });
  raider = { personId: place.personId, memberId: member.id, discordId: place.person.discordId };
  const lead = await prisma.person.findFirstOrThrow({ where: { discordId: PEOPLE.officer.discordId } });
  officer = lead.id;
  const actor = { kind: "person" as const, person: lead };
  const weekly = await addWeeklyNight(world.directory(), actor, { teamId: mainRaid, weekday: 3, hour: 19, minute: 0 });
  await addWeeklyRaid(world.directory(), actor, { teamNightId: weekly.id, instance: "ONY", size: 40 });
  const row = await prisma.raidNight.findFirstOrThrow({ where: { teamId: mainRaid, kind: "MANDATORY", startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" }, include: { raids: true } });
  night = row.id;
  ony = row.raids[0]!.id;
  setFeatures({ raidersOnSite: true });
  await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: true } });
});

afterEach(() => setFeatures());

const site = () => createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
const cookie = async (personId: string) => ({ cookie: `__Host-rc_session=${(await createSession(personId)).token}` });
const get = async (path: string, personId: string) => site().request(path, { headers: await cookie(personId) });
const put = async (path: string, body: unknown, personId: string) =>
  site().request(path, { method: "PUT", headers: { ...(await cookie(personId)), origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify(body) });

type Sheet = { version: number; people: { key: string }[]; state: string };
const sheet = async () => (await (await get(`/api/raid-nights/${night}/lineup`, officer)).json()) as Sheet;

describe("the sheet", () => {
  it("is officers' only: a raider can't read or save it", async () => {
    expect((await get(`/api/raid-nights/${night}/lineup`, officer)).status).toBe(200);
    expect((await get(`/api/raid-nights/${night}/lineup`, raider.personId)).status).toBe(403);
    const spots = [{ raidId: ony, group: 1, slot: 1, key: raider.memberId, spec: "MAIN" }];
    expect((await put(`/api/raid-nights/${night}/lineup`, { version: 0, order: [ony], spots, publish: true }, raider.personId)).status).toBe(403);
    expect(await prisma.nightLineup.count()).toBe(0);
  });

  it("refuses a body that isn't an object, a stale version and someone not in", async () => {
    expect((await put(`/api/raid-nights/${night}/lineup`, [1], officer)).status).toBe(400);
    const spots = [{ raidId: ony, group: 1, slot: 1, key: raider.memberId, spec: "MAIN" }];
    expect((await put(`/api/raid-nights/${night}/lineup`, { version: 0, order: [ony], spots, publish: false }, officer)).status).toBe(200);
    const stale = await put(`/api/raid-nights/${night}/lineup`, { version: 0, order: [ony], spots, publish: false }, officer);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "stale", version: 1 });
    // Someone who called out: a new spot for them is refused by name, while a
    // spot saved before they called out stays (it shows as theirs to replace).
    const gone = await prisma.teamMember.findFirstOrThrow({ where: { teamId: mainRaid, type: "RAIDER", endedAt: null, personId: { not: raider.personId } } });
    const goneKey = (await prisma.guildMember.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, personId: gone.personId } })).id;
    expect((await put(`/api/raid-nights/${night}/me`, { out: true }, gone.personId)).status).toBe(200);
    const out = await put(`/api/raid-nights/${night}/lineup`, { version: 1, order: [ony], spots: [...spots, { raidId: ony, group: 1, slot: 2, key: goneKey, spec: "MAIN" }], publish: false }, officer);
    expect(out.status).toBe(409);
    expect(await out.json()).toMatchObject({ error: "not_in" });
  });

  it("a night that doesn't exist, or an id that isn't one, is refused without a 500", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
      const res = await get(`/api/raid-nights/${id}/lineup`, officer);
      expect([403, 404]).toContain(res.status);
    }
  });
});

describe("a published raid", () => {
  it("a raider sees only what was published, with their own line marked and nothing officers-only", async () => {
    const other = (await sheet()).people.find((p) => p.key !== raider.memberId)!;
    const published = [{ raidId: ony, group: 1, slot: 1, key: raider.memberId, spec: "MAIN" }];
    // Before publishing, a raider sees no lineup at all.
    expect((await put(`/api/raid-nights/${night}/lineup`, { version: 0, order: [ony], spots: published, publish: false }, officer)).status).toBe(200);
    expect((await get(`/api/raid-nights/${night}/raids/${ony}/lineup`, raider.personId)).status).toBe(404);
    let page = (await (await get(`/api/raid-nights/${night}`, raider.personId)).json()) as { lineup: { publishedRaidIds: string[]; mine: unknown[]; state: unknown; toFill: unknown } };
    expect(page.lineup).toMatchObject({ publishedRaidIds: [], mine: null, state: null, toFill: null });
    // Published, then a newer draft with someone else in their spot.
    expect((await put(`/api/raid-nights/${night}/lineup`, { version: 1, order: [ony], spots: published, publish: true }, officer)).status).toBe(200);
    expect((await put(`/api/raid-nights/${night}/lineup`, { version: 2, order: [ony], spots: [{ raidId: ony, group: 1, slot: 1, key: other.key, spec: "MAIN" }], publish: false }, officer)).status).toBe(200);
    const res = await get(`/api/raid-nights/${night}/raids/${ony}/lineup`, raider.personId);
    expect(res.status).toBe(200);
    const raw = await res.text();
    const body = JSON.parse(raw) as { spots: { group: number; slot: number; person: { me: boolean } | null }[] };
    expect(body.spots).toHaveLength(1);
    expect(body.spots[0]).toMatchObject({ group: 1, slot: 1, person: { me: true } });
    for (const secret of [raider.personId, raider.memberId, raider.discordId, other.key, officer, "savedBy", "attendance", "noShows", "calledOut", "discordId"]) expect(raw, secret).not.toContain(secret);
    page = (await (await get(`/api/raid-nights/${night}`, raider.personId)).json()) as typeof page;
    expect(page.lineup.publishedRaidIds).toEqual([ony]);
    expect(page.lineup.mine).toHaveLength(1);
    expect(page.lineup.state).toBeNull();
  });

  it("someone who called out after publishing shows as an open spot, not by name", async () => {
    const published = [{ raidId: ony, group: 1, slot: 1, key: raider.memberId, spec: "MAIN" }];
    expect((await put(`/api/raid-nights/${night}/lineup`, { version: 0, order: [ony], spots: published, publish: true }, officer)).status).toBe(200);
    expect((await put(`/api/raid-nights/${night}/me`, { out: true }, raider.personId)).status).toBe(200);
    const other = await prisma.teamMember.findFirstOrThrow({ where: { teamId: mainRaid, type: "RAIDER", endedAt: null, personId: { not: raider.personId } } });
    const body = (await (await get(`/api/raid-nights/${night}/raids/${ony}/lineup`, other.personId)).json()) as { spots: { person: unknown }[] };
    expect(body.spots[0]!.person).toBeNull();
  });
});
