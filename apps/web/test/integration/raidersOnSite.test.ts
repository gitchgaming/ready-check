// Raiders on the site (the staging-only switch): with it on, an approved
// Raider signs in and sees what officers see, read only, and the server holds
// back everything officers-only: officer notes, join notes, decline reasons,
// waiting requests, Trials' review dates and the player page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, MEMBER, SERVER, World } from "../../src/testing/world.js";
import { freelancerWhere } from "@ready-check/core/nightRoster.js";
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
  // The guild lets its raiders sign in (owner, 2026-12-30); off by default.
  await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: true } });
});

afterEach(() => setFeatures());

const site = () => createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
const cookie = async (personId: string) => ({ cookie: `__Host-rc_session=${(await createSession(personId)).token}` });
const get = async (path: string, personId = raider.personId) => site().request(path, { headers: await cookie(personId) });
const send = async (method: string, path: string, body: unknown, personId = raider.personId) =>
  site().request(path, { method, headers: { ...(await cookie(personId)), origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify(body) });

/** A seeded Freelancer who signed up for a coming Mandatory night, so they're on its bench. */
async function benchedFreelancer() {
  const { addWeeklyNight, addWeeklyRaid } = await import("@ready-check/core/raidNights.js");
  const officer = await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } });
  const actor = { kind: "person" as const, person: officer };
  const weekly = await addWeeklyNight(world.directory(), actor, { teamId: mainRaid, weekday: 3, hour: 19, minute: 0 });
  await addWeeklyRaid(world.directory(), actor, { teamNightId: weekly.id, instance: "ONY", size: 40 });
  const night = (await prisma.raidNight.findFirstOrThrow({ where: { teamId: mainRaid, kind: "MANDATORY", startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" } })).id;
  const member = await prisma.guildMember.findFirstOrThrow({ where: { AND: [freelancerWhere(seeded.guildIds.main), { person: { discordId: { startsWith: "92000000000000" } } }] }, orderBy: { requestedAt: "asc" } });
  expect((await send("PUT", `/api/raid-nights/${night}/me`, { signedUp: true }, member.personId)).status).toBe(200);
  return { freelancer: { personId: member.personId, memberId: member.id }, night, officer: officer.id };
}

describe("an approved Raider, with the switch on", () => {
  it("is let in, with Home, Schedule, Roster and My character in the menu", async () => {
    const body = (await (await get("/api/session")).json()) as Record<string, unknown>;
    expect(body).toMatchObject({ signedIn: true, access: "open" });
    expect(body.pages).toEqual(["home", "schedule", "roster", "me"]);
    // A Freelancer's menu has it too: it's where they sign up (UX).
    await prisma.teamMember.updateMany({ where: { person: { discordId: MEMBER.discordId }, endedAt: null }, data: { endedAt: new Date(), endReason: "REMOVED_FROM_TEAM" } });
    expect(((await (await get("/api/session")).json()) as { pages: string[] }).pages).toEqual(["home", "schedule", "roster", "me"]);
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
    expect(body.today).toMatchObject({ onTeam: true, needs: null, rank: "RAIDER" });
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

describe("Take attendance and the attendance card", () => {
  // The owner, 2027-01-02: attendance is the guild's to see, so a Raider reads everyone's marks and their own card;
  // only officers set them, and who set one never leaves the server.
  it("a Raider sees the guild's marks and their own card, never who set a mark, and can't set one", async () => {
    // A raid night that started an hour ago, with a no-show mark on the raider and an excused one on a teammate.
    const { addWeeklyNight, addWeeklyRaid } = await import("@ready-check/core/raidNights.js");
    const lead = await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } });
    const weekly = await addWeeklyNight(world.directory(), { kind: "person", person: lead }, { teamId: mainRaid, weekday: 3, hour: 19, minute: 0 });
    await addWeeklyRaid(world.directory(), { kind: "person", person: lead }, { teamNightId: weekly.id, instance: "ONY", size: 40 });
    const night = await prisma.raidNight.findFirstOrThrow({ where: { teamId: mainRaid, kind: "MANDATORY", removedAt: null, cancelledAt: null, raids: { some: { removedAt: null, cancelledAt: null } } }, orderBy: { startsAt: "asc" } });
    await prisma.raidNight.update({ where: { id: night.id }, data: { startsAt: new Date(Date.now() - 3_600_000) } });
    const mate = await prisma.teamMember.findFirstOrThrow({ where: { teamId: mainRaid, endedAt: null, id: { not: raider.teamMemberId } } });
    await prisma.nightMark.create({ data: { guildId: seeded.guildIds.main, teamId: mainRaid, raidNightId: night.id, teamMemberId: raider.teamMemberId, personId: raider.personId, mark: "NO_SHOW", markedById: lead.id } });
    await prisma.nightMark.create({ data: { guildId: seeded.guildIds.main, teamId: mainRaid, raidNightId: night.id, teamMemberId: mate.id, personId: mate.personId, mark: "EXCUSED", markedById: lead.id } });
    const page = (await (await get(`/api/raid-nights/${night.id}`)).json()) as { marks: Record<string, string>; can: { attendance: boolean } };
    expect(page.marks).toEqual({ [raider.teamMemberId]: "NO_SHOW", [mate.id]: "EXCUSED" });
    expect(page.can.attendance).toBe(false);
    const me = (await (await get("/api/me")).json()) as { teams: { attendance?: { noShows: number } }[] };
    expect(me.teams[0]!.attendance?.noShows).toBe(1);
    for (const path of ["/api/me", `/api/raid-nights/${night.id}`, "/api/home", `/api/teams/${mainRaid}/schedule`]) {
      const raw = await (await get(path)).text();
      expect(raw, path).not.toMatch(/markedBy/);
      expect(raw, path).not.toContain(lead.id);
    }
    expect((await send("PUT", `/api/raid-nights/${night.id}/marks/${raider.teamMemberId}`, { mark: "THERE" })).status).toBe(403);
    expect((await send("PUT", `/api/raid-nights/${night.id}/marks/${mate.id}`, { mark: "NO_SHOW" })).status).toBe(403);
    // The player page stays officers' (its note and review date): the guild's view of others waits for the Roster's quick look.
    expect((await get(`/api/places/${mate.id}/player`)).status).toBe(403);
    const player = (await (await get(`/api/places/${raider.teamMemberId}/player`, lead.id)).json()) as { attendance: { noShows: number } };
    expect(player.attendance.noShows).toBe(1);
  });
});

describe("Freelancers and the bench", () => {
  it("a Raider sees who's on the bench and who was brought in, never when or by whom, and can't change it", async () => {
    const { freelancer, night, officer } = await benchedFreelancer();
    expect((await send("PUT", `/api/raid-nights/${night}/members/${freelancer.memberId}`, { in: true }, officer)).status).toBe(200);
    for (const path of [`/api/raid-nights/${night}`, `/api/teams/${mainRaid}/schedule`, "/api/home", "/api/me", `/api/teams/${mainRaid}/roster`]) {
      for (const who of [raider.personId, freelancer.personId, officer]) {
        const raw = await (await get(path, who)).text();
        expect(raw, path).not.toMatch(/broughtInAt|broughtInById/);
        if (who !== officer) expect(raw, path).not.toContain(officer);
      }
    }
    const page = (await (await get(`/api/raid-nights/${night}`)).json()) as { people: { memberId: string | null; broughtIn: boolean }[] };
    expect(page.people.find((x) => x.memberId === freelancer.memberId)).toMatchObject({ broughtIn: true });
    for (const who of [raider.personId, freelancer.personId]) {
      for (const [method, path, body] of [
        ["PUT", `/api/raid-nights/${night}/members/${freelancer.memberId}`, { in: false }],
        ["PUT", `/api/raid-nights/${night}/members/${freelancer.memberId}`, { signedUp: false }],
        ["PUT", `/api/raid-nights/${night}/members/${freelancer.memberId}/mark`, { mark: "NO_SHOW" }],
        ["PUT", `/api/members/${freelancer.memberId}/note`, { text: "mine" }],
      ] as const) expect((await send(method, path, body, who)).status, `${method} ${path}`).toBe(403);
      expect((await get(`/api/members/${freelancer.memberId}/player`, who)).status).toBe(403);
    }
    expect(await prisma.signUp.count({ where: { raidNightId: night, endedAt: null, broughtInAt: { not: null } } })).toBe(1);
  });

  it("a Freelancer signs in, sees the night, and signs up and cancels for themselves", async () => {
    const { freelancer, night } = await benchedFreelancer();
    const today = ((await (await get("/api/home", freelancer.personId)).json()) as { today: Record<string, unknown> }).today;
    expect(today).toMatchObject({ onTeam: false, freelancer: true, rank: "FREELANCER", needs: null });
    expect((await send("PUT", `/api/raid-nights/${night}/me`, { signedUp: false }, freelancer.personId)).status).toBe(200);
    expect(await prisma.signUp.count({ where: { raidNightId: night, endedAt: null } })).toBe(0);
    expect((await send("PUT", `/api/raid-nights/${night}/me`, { out: true }, freelancer.personId)).status).toBeGreaterThanOrEqual(400);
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

describe("the guild's own setting", () => {
  const officerId = async () => (await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } })).id;

  it("off, the same Raider isn't let in, though the switch is on", async () => {
    await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: false } });
    const body = (await (await get("/api/session")).json()) as Record<string, unknown>;
    expect(body).toMatchObject({ signedIn: true, access: "closed" });
    expect((await get(`/api/teams/${mainRaid}/roster`)).status).toBe(403);
    expect((await get(`/api/teams/${mainRaid}/schedule`)).status).toBe(403);
  });

  it("an officer turns it off and on, audited; a Raider can't, and setup shows who may", async () => {
    const officer = await officerId();
    expect((await send("PUT", `/api/guilds/${seeded.guildIds.main}/raider-sign-in`, { on: false })).status).toBe(403);
    const setup = (await (await get(`/api/guilds/${seeded.guildIds.main}/setup`, officer)).json()) as { can: { raiderSignIn: boolean }; settings: { raidersSignIn: boolean } };
    expect(setup.can.raiderSignIn).toBe(true);
    expect(setup.settings.raidersSignIn).toBe(true);
    const off = await send("PUT", `/api/guilds/${seeded.guildIds.main}/raider-sign-in`, { on: false }, officer);
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ raidersSignIn: false });
    expect([401, 403]).toContain((await get("/api/me")).status);
    // Turning it off signs raiders out; that runs after the answer, one person at a time (slow while the whole suite runs), so wait for it before turning it back on.
    await vi.waitFor(async () => expect(await prisma.session.count({ where: { personId: raider.personId } })).toBe(0), { timeout: 5000 });
    const rows = await prisma.auditLog.findMany({ where: { action: "guild.raiderSignIn", guildId: seeded.guildIds.main } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.change).toEqual({ before: { raidersSignIn: true }, after: { raidersSignIn: false } });
    expect((await send("PUT", `/api/guilds/${seeded.guildIds.main}/raider-sign-in`, { on: "yes" }, officer)).status).toBe(400);
    expect((await send("PUT", `/api/guilds/${seeded.guildIds.main}/raider-sign-in`, { on: true }, officer)).status).toBe(200);
    expect((await get("/api/me")).status).toBe(200);
    // It signs in and calls the site a dozen times, so a busy CI runner can pass 5 s (QA's M2).
  }, 20_000);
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

describe("the Roster's quick look", () => {
  const officerId = async () => (await prisma.person.findFirstOrThrow({ where: { discordId: (await import("../../src/testing/world.js")).PEOPLE.officer.discordId } })).id;

  it("shows a Raider anyone's attendance, never a note, a review date, the place history or who marked them", async () => {
    const officer = await officerId();
    const paths = [`/api/places/${raider.teamMemberId}/quick`, `/api/places/${trial.teamMemberId}/quick`];
    for (const path of paths) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      const raw = await res.text();
      expect(raw, path).not.toContain(NOTE);
      expect(raw, path).not.toMatch(/"reviewBy":"/);
      expect(raw, path).not.toMatch(/"history":|markedBy|broughtInBy/);
      expect(raw, path).not.toContain(officer);
      const body = JSON.parse(raw) as { note: unknown; attendance?: unknown; can: { manage: boolean; note: boolean } };
      expect(body.note).toBeNull();
      expect(body.attendance, path).toBeDefined();
      expect(body.can).toEqual({ manage: false, note: false });
    }
  });

  it("shows an officer the note, a Trial's review date and the place history", async () => {
    const officer = await officerId();
    const mine = (await (await get(`/api/places/${raider.teamMemberId}/quick`, officer)).json()) as { note: { text: string } | null; history: unknown[]; can: { manage: boolean; note: boolean } };
    expect(mine.note?.text).toBe(NOTE);
    expect(mine.history.length).toBeGreaterThan(0);
    expect(mine.can).toEqual({ manage: true, note: true });
    const t = (await (await get(`/api/places/${trial.teamMemberId}/quick`, officer)).json()) as { reviewBy: string | null };
    expect(t.reviewBy).toMatch(/^\d{4}-/);
  });

  it("is refused to a guild whose raiders can't sign in, and names nobody who isn't on the Roster", async () => {
    const gone = await prisma.teamMember.findFirstOrThrow({ where: { teamId: mainRaid, endedAt: null, id: { notIn: [raider.teamMemberId, trial.teamMemberId] } } });
    await prisma.teamMember.update({ where: { id: gone.id }, data: { endedAt: new Date(), endReason: "REMOVED_FROM_TEAM" } });
    expect((await get(`/api/places/${gone.id}/quick`)).status).toBe(404);
    await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: false } });
    expect((await get(`/api/places/${raider.teamMemberId}/quick`)).status).toBe(403);
  });

  it("opens a Freelancer's by their membership", async () => {
    const member = await prisma.guildMember.findFirstOrThrow({ where: { AND: [freelancerWhere(seeded.guildIds.main), { person: { discordId: { startsWith: "92000000000000" } } }] } });
    const body = (await (await get(`/api/members/${member.id}/quick`)).json()) as { teamMemberId: string | null; memberId: string; type: string };
    expect(body).toMatchObject({ teamMemberId: null, memberId: member.id, type: "FREE_LANCER" });
  });
});
