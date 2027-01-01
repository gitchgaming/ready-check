// View as (staging only; Security's conditions for it): a guild leader sees
// the site as one of the guild's test people. The choice lives on their
// session, counts only while every check passes, keeps them to the chosen
// guild, and every change made under it names the real person.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { createSession } from "@ready-check/core/sessions.js";
import { announce } from "@ready-check/core/changes.js";
import { runViewingAs } from "@ready-check/core/viewAsScope.js";
import { createSite } from "../../src/app.js";
import { startSite, type RunningSite } from "../../src/start.js";
import { openStream, sleep, type OpenStream, type SseEvent } from "../../../../test/sse.js";
import { makeCharacter, makeGuildMember, makeRosterCharacter, makePerson, makeTeamMember } from "../../../../test/forever.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, PEOPLE, ROLE, SERVER, World } from "../../src/testing/world.js";

const world = new World();
let seeded: Seeded;
let leaderId: string;
let token: string;
let ghost: { id: string; discordId: string; characterId: string };
let mainRaid: string;

const site = () => createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
const headers = (t = token) => ({ cookie: `__Host-rc_session=${t}`, origin: "http://localhost", "content-type": "application/json" });
const get = (path: string, t = token) => site().request(path, { headers: headers(t) });
const send = (method: string, path: string, body?: unknown, t = token) => site().request(path, { method, headers: headers(t), body: body === undefined ? undefined : JSON.stringify(body) });
const session = async () => (await (await get("/api/session")).json()) as { person: { id: string }; me: { id: string }; viewing: { personId: string; name: string } | null; canViewAs: boolean; pages?: string[] };
const viewAs = (personId: string, guildId = seeded.guildIds.main) => send("POST", "/api/view-as", { guildId, personId });

/** A test person in a guild, as /ghosts makes them: a Raider with one character. */
async function makeGhost(guildId: string, teamId?: string) {
  const discordId = `ghost:${randomUUID()}`;
  const person = await makePerson({ id: randomUUID(), discordId, displayName: "Morwen", isTest: true });
  const character = await makeCharacter(person, { id: randomUUID(), firstName: "Morwen", lastName: "Ashveil", nameKey: "morwen ashveil", class: "PRIEST" }, { spec: "Holy", role: "HEALER" });
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId } });
  await makeGuildMember(guild, person, { id: randomUUID() });
  if (teamId) {
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    const place = await makeTeamMember(team, person, person, { id: randomUUID() });
    await makeRosterCharacter(place, character, { id: randomUUID() });
  }
  return { id: person.id, discordId, characterId: character.id };
}

beforeEach(async () => {
  vi.stubEnv("GHOSTS_ENABLED", "1");
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging");
  world.reset();
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
  Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: "postgresql://app@localhost:5432/ready_check_test" });
  try {
    seeded = await resetAndSeed(world.directory());
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
  setFeatures({ raidersOnSite: true });
  await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: true } });
  mainRaid = (await prisma.team.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, name: "Main Raid" } })).id;
  leaderId = seeded.personIds.leader;
  token = (await createSession(leaderId)).token;
  ghost = await makeGhost(seeded.guildIds.main, mainRaid);
  world.current.join(SERVER.main, ghost.discordId);
});

afterEach(() => {
  setFeatures();
  vi.unstubAllEnvs();
});

describe("View as", () => {
  it("lists the guild's test people for its leader, and the site answers as them", async () => {
    expect((await session()).canViewAs).toBe(true);
    const picker = (await (await get("/api/view-as")).json()) as { guild: { id: string }; people: { personId: string; name: string; rank: string; team: string | null }[] };
    expect(picker.guild.id).toBe(seeded.guildIds.main);
    expect(picker.people).toEqual([{ personId: ghost.id, name: "Morwen Ashveil", wowClass: "PRIEST", rank: "RAIDER", team: "Main Raid" }]);
    expect((await viewAs(ghost.id)).status).toBe(200);
    const now = await session();
    expect(now.person.id).toBe(ghost.id);
    expect(now.me.id).toBe(leaderId);
    expect(now.viewing).toMatchObject({ personId: ghost.id, name: "Morwen Ashveil", rank: "RAIDER", team: "Main Raid" });
    // A Raider's menu, not the leader's.
    expect(now.pages).not.toContain("setup");
    const me = (await (await get("/api/me")).json()) as { characters: { id: string }[] };
    expect(me.characters.map((c) => c.id)).toEqual([ghost.characterId]);
    expect((await get(`/api/guilds/${seeded.guildIds.main}/setup`)).status).toBe(403);
  });

  it("never picks a real member", async () => {
    const real = await prisma.teamMember.findFirstOrThrow({ where: { teamId: mainRaid, endedAt: null, person: { isTest: false } } });
    const res = await viewAs(real.personId);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "not_test_person" });
    expect((await prisma.session.findFirstOrThrow({ where: { personId: leaderId } })).viewAsPersonId).toBeNull();
  });

  it("is only for a guild leader: an officer is refused", async () => {
    const officer = (await createSession(seeded.personIds.officer)).token;
    expect((await get("/api/view-as", officer)).status).toBe(403);
    expect((await send("POST", "/api/view-as", { guildId: seeded.guildIds.main, personId: ghost.id }, officer)).status).toBe(403);
  });

  it("falls back to the real person, and clears the choice, once they lose the guild leader role", async () => {
    await viewAs(ghost.id);
    world.current.removeRole(SERVER.main, PEOPLE.leader.discordId, ROLE.leader);
    expect((await session()).person.id).toBe(leaderId);
    expect((await prisma.session.findFirstOrThrow({ where: { personId: leaderId } })).viewAsPersonId).toBeNull();
  });

  it.each([
    ["with ghosts off", { GHOSTS_ENABLED: "" }],
    ["in production", { RAILWAY_ENVIRONMENT_NAME: "production" }],
  ])("ignores a stored choice %s", async (_name, env) => {
    await viewAs(ghost.id);
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const now = await session();
    expect(now.person.id).toBe(leaderId);
    expect(now.viewing).toBeNull();
    expect(now.canViewAs).toBe(false);
    expect((await viewAs(ghost.id)).status).toBe(404);
  });

  it("keeps them to the chosen guild: the second guild is refused while seen as someone in the first", async () => {
    // A test person is a member of every server, so give them a place in the second guild too.
    await prisma.guild.update({ where: { id: seeded.guildIds.second }, data: { raidersSignIn: true } });
    await makeGuildMember(await prisma.guild.findUniqueOrThrow({ where: { id: seeded.guildIds.second } }), (await prisma.person.findUniqueOrThrow({ where: { id: ghost.id } })), { id: randomUUID() });
    world.current.join(SERVER.second, ghost.discordId);
    await viewAs(ghost.id);
    expect((await get(`/api/guilds/${seeded.guildIds.main}/teams`)).status).toBe(200);
    expect((await get(`/api/guilds/${seeded.guildIds.second}/teams`)).status).toBe(403);
    const home = (await (await get("/api/home")).json()) as { rosterGuilds: { id: string }[] };
    expect(home.rosterGuilds.map((g) => g.id)).toEqual([seeded.guildIds.main]);
  });

  it("names the real person on every change made as the test person", async () => {
    await viewAs(ghost.id);
    expect((await send("PATCH", `/api/characters/${ghost.characterId}`, { firstName: "Morwyn" })).status).toBe(200);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { actorPersonId: ghost.id }, orderBy: { at: "desc" } });
    expect(row.actedForPersonId).toBe(leaderId);
    const started = await prisma.auditLog.findFirstOrThrow({ where: { action: "site.viewAs", subjectIds: { has: ghost.id } } });
    expect([started.actorPersonId, started.subjectIds, started.actedForPersonId]).toEqual([leaderId, [ghost.id], null]);
  });

  it("Back to me clears only this session's choice", async () => {
    const other = (await createSession(leaderId)).token;
    await viewAs(ghost.id);
    await send("POST", "/api/view-as", { guildId: seeded.guildIds.main, personId: ghost.id }, other);
    expect((await send("DELETE", "/api/view-as")).status).toBe(200);
    expect((await session()).person.id).toBe(leaderId);
    const otherNow = (await (await get("/api/session", other)).json()) as { person: { id: string } };
    expect(otherNow.person.id).toBe(ghost.id);
  });

  it("an Officer mark from the guild leader makes a test person an officer, audited, and never a real person", async () => {
    const mark = (personId: string, on: boolean, t = token) => send("PUT", "/api/view-as/officer", { guildId: seeded.guildIds.main, personId, on }, t);
    expect((await mark(ghost.id, true, (await createSession(seeded.personIds.officer)).token)).status).toBe(403);
    expect((await mark(seeded.personIds.officer, true)).status).toBe(400);
    expect((await mark(ghost.id, true)).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: "ghosts.officer", actorPersonId: leaderId } })).toBe(1);
    await viewAs(ghost.id);
    expect((await session()).pages).toContain("requests");
    // Ghosts off: the mark means nothing.
    await send("DELETE", "/api/view-as");
    vi.stubEnv("GHOSTS_ENABLED", "");
    const ghostToken = await prisma.guildMember.findFirstOrThrow({ where: { personId: ghost.id } });
    expect(ghostToken.testOfficer).toBe(true);
  });
});

describe("View as, live updates", () => {
  const running: RunningSite[] = [];
  const opened: OpenStream[] = [];
  afterEach(async () => {
    for (const s of opened.splice(0)) s.abort();
    await Promise.all(running.splice(0).map((r) => r.close()));
  });
  async function live() {
    const r = await startSite({
      port: 0,
      hostname: "127.0.0.1",
      directory: world.directory(),
      allowedServerIds: [...ALLOWED_SERVER_IDS],
      logError: () => {},
      events: { heartbeatMs: 120, coalesceMs: 30, throttleMs: 100, maxPerPerson: 5, maxTotal: 500 },
    } as Parameters<typeof startSite>[0]);
    if (!r) throw new Error("the site didn't start");
    running.push(r);
    return r;
  }
  async function stream(r: RunningSite, t: string) {
    const s = await openStream(`http://127.0.0.1:${r.port}/api/events`, { cookie: `__Host-rc_session=${t}` });
    opened.push(s);
    expect(s.status).toBe(200);
    await s.next((e) => e.event === "ready");
    return s;
  }
  const record = (guildId: string) => announce({ kind: "record", guildId, action: "guild.mapRole", targetIds: ["00000000-0000-4000-8000-0000000000aa"] });
  const changeFor = (guildId: string) => (e: SseEvent) => e.event === "change" && ((e.json as { guildIds?: string[] }).guildIds ?? []).includes(guildId);
  const heard = (s: OpenStream, guildId: string) => s.events.some(changeFor(guildId));

  it("a test person's stream hears only the chosen guild, even when two leaders view them in two guilds", async () => {
    // The same test person is in both guilds; each guild's leader views them in their own.
    const second = await prisma.guild.update({ where: { id: seeded.guildIds.second }, data: { raidersSignIn: true } });
    await makeGuildMember(second, await prisma.person.findUniqueOrThrow({ where: { id: ghost.id } }), { id: randomUUID() });
    world.current.join(SERVER.second, ghost.discordId);
    const secondToken = (await createSession(seeded.personIds.secondLeader)).token;
    expect((await viewAs(ghost.id)).status).toBe(200);
    expect((await send("POST", "/api/view-as", { guildId: seeded.guildIds.second, personId: ghost.id }, secondToken)).status).toBe(200);
    const r = await live();
    const inMain = await stream(r, token);
    const inSecond = await stream(r, secondToken);
    // Announced from inside a view, as a change made while viewing would be: the hub doesn't inherit it.
    runViewingAs({ guildId: seeded.guildIds.main, ghostPersonId: ghost.id, realPersonId: leaderId }, () => record(seeded.guildIds.second));
    await inSecond.next(changeFor(seeded.guildIds.second));
    record(seeded.guildIds.main);
    await inMain.next(changeFor(seeded.guildIds.main));
    await sleep(300);
    expect(heard(inMain, seeded.guildIds.second)).toBe(false);
    expect(heard(inSecond, seeded.guildIds.main)).toBe(false);
  });

  it("Back to me closes the viewing stream so the page reconnects as the leader", async () => {
    await viewAs(ghost.id);
    const r = await live();
    const s = await stream(r, token);
    expect((await send("DELETE", "/api/view-as")).status).toBe(200);
    await s.next((e) => e.event === "closed" && (e.json as { reason?: string }).reason === "restarting");
  });
});

describe("View as and lineups (Security review 1)", () => {
  it("a leader viewing as a test Raider can't open or save the sheet, and sees only the published lineup", async () => {
    const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    expect((await send("POST", `/api/teams/${mainRaid}/raids`, { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "ONY" })).status).toBe(201);
    const { weeks } = (await (await get(`/api/teams/${mainRaid}/schedule`)).json()) as { weeks: { nights: { id: string; raids: unknown[] }[] }[] };
    const night = weeks.flatMap((w) => w.nights).find((n) => n.raids.length > 0)!.id;
    const sheet = (await (await get(`/api/raid-nights/${night}/lineup`)).json()) as { raids: { id: string }[]; people: { key: string }[] };
    const order = sheet.raids.map((r) => r.id);
    const raidId = order[0]!;
    const spot = (i: number) => ({ raidId, group: 1, slot: i + 1, key: sheet.people[i]!.key, spec: "MAIN" });
    expect((await send("PUT", `/api/raid-nights/${night}/lineup`, { version: 0, order, spots: [spot(0)], publishRaids: order })).status).toBe(200);
    expect((await send("PUT", `/api/raid-nights/${night}/lineup`, { version: 1, order, spots: [spot(0), spot(1)], publish: false })).status).toBe(200);
    expect((await viewAs(ghost.id)).status).toBe(200);
    expect((await get(`/api/raid-nights/${night}/lineup`)).status).toBe(403);
    expect((await send("PUT", `/api/raid-nights/${night}/lineup`, { version: 2, order, spots: [], publishRaids: order })).status).toBe(403);
    const answer = await get(`/api/raid-nights/${night}/raids/${raidId}/lineup`);
    expect(answer.status).toBe(200);
    const filled = JSON.stringify(await answer.json()).match(/"person":\{/g)?.length ?? 0;
    expect(filled).toBe(1);
    const nightPage = (await (await get(`/api/raid-nights/${night}`)).json()) as { lineup: { state: unknown; toFill: unknown; unpublished: unknown } | null };
    expect(nightPage.lineup?.state).toBeNull();
    expect(nightPage.lineup?.toFill).toBeNull();
    expect(nightPage.lineup?.unpublished).toBeNull();
  });
});
