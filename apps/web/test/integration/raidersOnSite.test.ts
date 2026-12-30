// Raiders on the site (the staging-only switch): with it on, an approved
// Raider signs in and sees what officers see, read only, and the server holds
// back everything officers-only: officer notes, join notes, decline reasons,
// waiting requests, Trials' review dates and the player page.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, SERVER, World } from "../../src/testing/world.js";
import { mePage } from "@ready-check/core/mePage.js";

const world = new World();
let seeded: Seeded;
let mainRaid: string;
let raider: { personId: string; teamMemberId: string; characterId: string };
let trial: { teamMemberId: string };

const NOTE = "Officers only: late twice this month";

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
    include: { characters: { where: { endedAt: null, isMain: true } } },
    orderBy: { addedAt: "asc" },
  });
  raider = { personId: place.personId, teamMemberId: place.id, characterId: place.characters[0]!.characterId };
  trial = { teamMemberId: (await prisma.teamMember.findFirstOrThrow({ where: { teamId: mainRaid, type: "TRIAL", endedAt: null, reviewBy: { not: null } } })).id };
  // An officer note on the raider's own main, which they must never see.
  await prisma.guildCharacterNote.create({ data: { guildId: seeded.guildIds.main, characterId: raider.characterId, officerNote: NOTE } });
  setFeatures({ raidersOnSite: true });
});

afterEach(() => setFeatures());

const site = () => createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
const cookie = async (personId: string) => ({ cookie: `__Host-rc_session=${(await createSession(personId)).token}` });
const get = async (path: string, personId = raider.personId) => site().request(path, { headers: await cookie(personId) });
const send = async (method: string, path: string, body: unknown, personId = raider.personId) =>
  site().request(path, { method, headers: { ...(await cookie(personId)), origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify(body) });

describe("an approved Raider, with the switch on", () => {
  it("is let in, with Home, Schedule, Roster and My character in the menu", async () => {
    const body = (await (await get("/api/session")).json()) as Record<string, unknown>;
    expect(body).toMatchObject({ signedIn: true, access: "open" });
    expect(body.pages).toEqual(["home", "schedule", "roster", "me"]);
  });

  it("reads the pages officers read, and no response holds an officers-only detail", async () => {
    const paths = ["/api/session", "/api/home", `/api/guilds/${seeded.guildIds.main}/teams`, `/api/teams/${mainRaid}/roster`, `/api/teams/${mainRaid}/schedule`, "/api/me"];
    for (const path of paths) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      const raw = await res.text();
      expect(raw, path).not.toContain(NOTE);
      // Review dates: never a date, only null.
      expect(raw, path).not.toMatch(/"reviewBy":"/);
      expect(raw, path).not.toMatch(/"reviewDue":true/);
      expect(raw, path).not.toMatch(/"(note|notes|officerNote|declineReason|reason)":/);
    }
  });

  it("can't edit the roster: the rows don't open the player page", async () => {
    const body = (await (await get(`/api/teams/${mainRaid}/roster`)).json()) as { canManage: boolean };
    expect(body.canManage).toBe(false);
  });

  it("sees the roster by character names only: no one's Discord name", async () => {
    const body = (await (await get(`/api/teams/${mainRaid}/roster`)).json()) as { roster: { displayName: string | null }[] };
    expect(body.roster.length).toBeGreaterThan(0);
    expect(body.roster.every((p) => p.displayName === null)).toBe(true);
  });

  it("My character lists only teams in the site's listed servers", async () => {
    const discordId = (await prisma.person.findUniqueOrThrow({ where: { id: raider.personId } })).discordId;
    const actor = { kind: "person" as const, person: { id: raider.personId, discordId } };
    const listed = await mePage(world.directory(), actor, { allowedServerIds: [...ALLOWED_SERVER_IDS] });
    expect(listed.teams.map((t) => t.teamId)).toContain(mainRaid);
    // The same person, if the main server weren't listed: none of its teams.
    const unlisted = await mePage(world.directory(), actor, { allowedServerIds: [SERVER.second] });
    expect(unlisted.teams).toEqual([]);
    expect(unlisted.characters.length).toBe(listed.characters.length);
  });

  it("Home lists their guild for the Roster and Schedule pages, and no guild's setup", async () => {
    const body = (await (await get("/api/home")).json()) as { guilds: unknown[]; rosterGuilds: { id: string; name: string }[] };
    expect(body.guilds).toEqual([]);
    expect(body.rosterGuilds.map((g) => g.id)).toContain(seeded.guildIds.main);
  });

  it("Home has no Needs you", async () => {
    const body = (await (await get("/api/home")).json()) as { today: { needs: unknown; onTeam: boolean } };
    expect(body.today).toMatchObject({ onTeam: true, needs: null });
  });

  it("is refused every officers-only route", async () => {
    const refused: [string, string, unknown?][] = [
      ["GET", `/api/places/${raider.teamMemberId}/player`],
      ["GET", `/api/places/${trial.teamMemberId}/player`],
      ["PUT", `/api/places/${raider.teamMemberId}/note`, { text: "mine now" }],
      ["GET", `/api/guilds/${seeded.guildIds.main}/requests`],
      ["GET", `/api/guilds/${seeded.guildIds.main}/setup`],
      ["GET", `/api/teams/${mainRaid}/nights`],
      ["GET", `/api/teams/${mainRaid}/candidates`],
      ["POST", `/api/teams/${mainRaid}/raids`, {}],
      ["POST", `/api/places/${trial.teamMemberId}/type`, { version: 0, type: "RAIDER" }],
    ];
    for (const [method, path, body] of refused) {
      const res = method === "GET" ? await get(path) : await send(method, path, body ?? {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    expect((await prisma.guildCharacterNote.findFirstOrThrow({ where: { characterId: raider.characterId } })).officerNote).toBe(NOTE);
  });
});

describe("After the night and the attendance card", () => {
  it("are officers only: a Raider never gets a mark or a card, even about themselves", async () => {
    // A raid night that started an hour ago, with a no-show mark on the raider.
    const { addWeeklyNight, addWeeklyRaid } = await import("@ready-check/core/raidNights.js");
    const lead = await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } });
    const weekly = await addWeeklyNight(world.directory(), { kind: "person", person: lead }, { teamId: mainRaid, weekday: 3, hour: 19, minute: 0 });
    await addWeeklyRaid(world.directory(), { kind: "person", person: lead }, { teamNightId: weekly.id, instance: "ONY", size: 40 });
    const night = await prisma.raidNight.findFirstOrThrow({ where: { teamId: mainRaid, kind: "MANDATORY", removedAt: null, cancelledAt: null, raids: { some: { removedAt: null, cancelledAt: null } } }, orderBy: { startsAt: "asc" } });
    await prisma.raidNight.update({ where: { id: night.id }, data: { startsAt: new Date(Date.now() - 3_600_000) } });
    await prisma.nightMark.create({ data: { guildId: seeded.guildIds.main, teamId: mainRaid, raidNightId: night.id, teamMemberId: raider.teamMemberId, personId: raider.personId, mark: "NO_SHOW" } });
    for (const path of ["/api/me", `/api/raid-nights/${night.id}`, "/api/home", `/api/teams/${mainRaid}/schedule`]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      const raw = await res.text();
      expect(raw, path).not.toMatch(/"attendance":\{|"marks":/);
      expect(raw, path).not.toContain("NO_SHOW");
    }
    expect((await send("PUT", `/api/raid-nights/${night.id}/marks/${raider.teamMemberId}`, { mark: "THERE" })).status).toBe(403);
    const officer = await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } });
    const page = (await (await get(`/api/raid-nights/${night.id}`, officer.id)).json()) as { marks: Record<string, string> };
    expect(page.marks[raider.teamMemberId]).toBe("NO_SHOW");
    const player = (await (await get(`/api/places/${raider.teamMemberId}/player`, officer.id)).json()) as { attendance: { noShows: number } };
    expect(player.attendance.noShows).toBe(1);
  });
});

describe("with the switch off", () => {
  it("the same Raider isn't let in", async () => {
    setFeatures({ raidersOnSite: false });
    const body = (await (await get("/api/session")).json()) as Record<string, unknown>;
    expect(body).toMatchObject({ signedIn: true, access: "closed", reason: "not_open" });
    expect((await get(`/api/teams/${mainRaid}/roster`)).status).toBe(403);
  });
});

describe("an officer", () => {
  it("sees each person's Discord name on the roster", async () => {
    const officer = await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } });
    const body = (await (await get(`/api/teams/${mainRaid}/roster`, officer.id)).json()) as { roster: { displayName: string | null }[] };
    expect(body.roster.length).toBeGreaterThan(0);
    expect(body.roster.every((p) => typeof p.displayName === "string" && p.displayName.length > 0)).toBe(true);
  });

  it("sees the note and the Trial's review date on the player page", async () => {
    const officer = await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } });
    const player = (await (await get(`/api/places/${raider.teamMemberId}/player`, officer.id)).json()) as { note: { text: string } | null };
    expect(player.note?.text).toBe(NOTE);
    const trialPage = (await (await get(`/api/places/${trial.teamMemberId}/player`, officer.id)).json()) as { reviewBy: string | null };
    expect(trialPage.reviewBy).toMatch(/^\d{4}-/);
  });
});
