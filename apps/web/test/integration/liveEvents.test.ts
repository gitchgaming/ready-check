import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { announce, listenerCount } from "@ready-check/core/changes.js";
import { mapGuildRole } from "@ready-check/core/guildRoles.js";
import { createSession, deleteSession, deleteSessionsFor } from "@ready-check/core/sessions.js";
import { ROUTE_ACTIONS } from "../../src/access.js";
import { startSite, type RunningSite } from "../../src/start.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { openStream, sleep, type OpenStream, type SseEvent } from "../../../../test/sse.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// D6 through a real server: GET /api/events, the live stream. Guarded like
// any route, it sends only the guild ids the person may view (or all:true to
// a server's owner for their own server), coalesced and throttled, closes
// with a reason when the session ends or access is lost, never blocks a
// redeploy, and never names anyone. Real timers with small values; the
// clock for session expiry is createSite's `now`.

const S1 = "111111111111111111"; // listed: guild One; owned by the owner
const S2 = "222222222222222222"; // listed: guild Two; owned by the owner
const S3 = "333333333333333333"; // listed: no guild; owned by newOwner
const S4 = "444444444444444444"; // not listed: guild Four; owned by the owner
const ROLE = { leader: "500000000000000501", officer: "500000000000000502", two: "600000000000000601", four: "700000000000000701" };
const FAST = { heartbeatMs: 120, coalesceMs: 30, throttleMs: 100, maxPerPerson: 5, maxTotal: 500 };

type Who = "owner" | "leader" | "officer" | "officerTwo" | "member" | "newOwner";
let people: Record<Who, Person>;
let one: Guild;
let two: Guild;
let four: Guild;
let directory: FakeSiteDirectory;
let clock: Date;
let logged: unknown[];
const running: RunningSite[] = [];
const streams: OpenStream[] = [];

beforeEach(async () => {
  await resetForever();
  people = {
    owner: await makePerson({ discordId: "900000000000000001", displayName: "Owen Owner" }),
    leader: await makePerson({ discordId: "900000000000000002", displayName: "Lars Leader" }),
    officer: await makePerson({ discordId: "900000000000000003", displayName: "Olivia Officer" }),
    officerTwo: await makePerson({ discordId: "900000000000000004", displayName: "Tess Two" }),
    member: await makePerson({ discordId: "900000000000000005", displayName: "Mia Member" }),
    newOwner: await makePerson({ discordId: "900000000000000006", displayName: "Nora New" }),
  };
  one = await makeGuild({ serverId: S1, name: "Guild One" });
  two = await makeGuild({ serverId: S2, name: "Guild Two" });
  four = await makeGuild({ serverId: S4, name: "Guild Four" });
  await makeGuildRole(one, people.leader, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(one, people.leader, { roleId: ROLE.officer, level: "OFFICER" });
  await makeGuildRole(two, people.leader, { roleId: ROLE.two, level: "OFFICER" });
  await makeGuildRole(four, people.owner, { roleId: ROLE.four, level: "OFFICER" });
  for (const p of [people.leader, people.officer, people.member]) await makeGuildMember(one, p);
  await makeGuildMember(two, people.officerTwo);

  directory = new FakeSiteDirectory()
    .nameServer(S1, "Main Server")
    .nameServer(S2, "Second Server")
    .nameServer(S3, "New Server")
    .nameServer(S4, "Unlisted Server")
    .defineRole(S1, ROLE.leader)
    .defineRole(S1, ROLE.officer)
    .defineRole(S1, "500000000000000503")
    .defineRole(S2, ROLE.two)
    .join(S1, people.owner.discordId)
    .setOwner(S1, people.owner.discordId)
    .join(S1, people.leader.discordId, [ROLE.leader])
    .join(S1, people.officer.discordId, [ROLE.officer])
    .join(S1, people.member.discordId)
    .join(S2, people.owner.discordId)
    .setOwner(S2, people.owner.discordId)
    .join(S2, people.officerTwo.discordId, [ROLE.two])
    .join(S3, people.newOwner.discordId)
    .setOwner(S3, people.newOwner.discordId)
    .join(S4, people.owner.discordId, [ROLE.four])
    .setOwner(S4, people.owner.discordId);
  clock = new Date();
  logged = [];
});

afterEach(async () => {
  for (const s of streams.splice(0)) s.abort();
  await Promise.all(running.splice(0).map((site) => site.close()));
  vi.restoreAllMocks();
});

async function start(events: Partial<typeof FAST> = FAST) {
  const site = await startSite({
    port: 0,
    hostname: "127.0.0.1",
    directory,
    allowedServerIds: [S1, S2, S3],
    now: () => clock,
    logError: (error: unknown) => logged.push(error),
    events,
  } as Parameters<typeof startSite>[0]);
  if (!site) throw new Error("the site didn't start");
  running.push(site);
  return site;
}

async function cookieFor(who: Who, at: Date = clock) {
  const { token, sessionId } = await createSession(people[who].id, at);
  return { cookie: `__Host-rc_session=${token}`, token, sessionId };
}

async function open(site: RunningSite, who?: Who, headers: Record<string, string> = {}) {
  const cookie = who ? (await cookieFor(who)).cookie : undefined;
  return openWith(site, cookie, headers);
}

async function openWith(site: RunningSite, cookie?: string, headers: Record<string, string> = {}) {
  const stream = await openStream(`http://127.0.0.1:${site.port}/api/events`, { ...(cookie ? { cookie } : {}), ...headers });
  streams.push(stream);
  if (stream.status === 200) await stream.next((e) => e.event === "ready");
  return stream;
}

const isChange = (e: SseEvent) => e.event === "change";
const changeFor = (guildId: string) => (e: SseEvent) => isChange(e) && ((e.json as { guildIds?: string[] }).guildIds ?? []).includes(guildId);
const isAll = (e: SseEvent) => isChange(e) && (e.json as { all?: boolean }).all === true;
const closedWith = (reason: string) => (e: SseEvent) => e.event === "closed" && (e.json as { reason?: string }).reason === reason;
const record = (guildId: string) => announce({ kind: "record", guildId, action: "guild.mapRole", targetIds: ["00000000-0000-4000-8000-0000000000aa"] });

async function quiet(stream: OpenStream, ms = 400) {
  const before = stream.named("change").length;
  await sleep(ms);
  expect(stream.named("change").slice(before)).toEqual([]);
}

describe("the route", () => {
  it("is in the route table, behind a session at least", () => {
    // site.enter is checked by the stream itself, so a stream opened while the
    // cache is cold can stay open (the contract's "Cold cache"); refusals are
    // tested below.
    expect(["site.enter", "session"]).toContain(ROUTE_ACTIONS["GET /api/events"]);
  });

  it("answers 401 signed out and 403 refused before any stream opens", async () => {
    const site = await start();
    const signedOut = await open(site);
    expect(signedOut.status).toBe(401);
    expect(signedOut.res.headers.get("content-type")).not.toContain("text/event-stream");
    expect(JSON.parse(signedOut.raw())).toEqual({ error: "signed_out" });
    const member = await open(site, "member");
    expect(member.status).toBe(403);
    expect(JSON.parse(member.raw())).toEqual({ error: "not_allowed", reason: "not_open" });
  });

  it("opens with SSE headers, retry 5000 and a ready event first", async () => {
    const site = await start();
    const s = await open(site, "officer");
    expect(s.status).toBe(200);
    expect(s.res.headers.get("content-type")).toContain("text/event-stream");
    expect(s.res.headers.get("cache-control")).toContain("no-store");
    expect(s.res.headers.get("x-accel-buffering")).toBe("no");
    expect(s.retries).toContain(5000);
    expect(s.events[0]?.event).toBe("ready");
  });

  it("sends no CORS headers, even to a cross-origin request", async () => {
    const site = await start();
    const s = await open(site, "officer", { origin: "https://evil.example" });
    const cors = [...s.res.headers.keys()].filter((k) => k.startsWith("access-control-"));
    expect(cors).toEqual([]);
  });
});

describe("what it sends", () => {
  it("delivers a change made through core within 2 seconds (the exit criterion, default timings)", async () => {
    const site = await start({});
    const s = await open(site, "officer");
    const started = Date.now();
    await mapGuildRole(directory, { kind: "person", person: people.leader }, { guildId: one.id, roleId: "500000000000000503", level: "OFFICER" });
    await s.next(changeFor(one.id), 2000);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("an officer of one guild never hears another guild's changes; the owner of both hears both", async () => {
    const site = await start();
    const officer = await open(site, "officer");
    const officerTwo = await open(site, "officerTwo");
    const owner = await open(site, "owner");
    record(two.id);
    await officerTwo.next(changeFor(two.id));
    await owner.next(changeFor(two.id));
    await quiet(officer);
    record(one.id);
    await officer.next(changeFor(one.id));
    await owner.next(changeFor(one.id));
    expect(officerTwo.named("change").every((e) => !changeFor(one.id)(e))).toBe(true);
  });

  it("doesn't send a stream a change announced before it opened (its ready refetch shows it), but sends the next", async () => {
    const site = await start({ ...FAST, coalesceMs: 600 });
    const first = await open(site, "officer"); // keeps the hub listening
    record(one.id); // gathering for 600 ms
    const late = await open(site, "leader"); // opens inside that window, after the change
    await first.next(changeFor(one.id));
    await quiet(late, 300);
    record(one.id);
    await late.next(changeFor(one.id));
  });

  it("turns a server event into only the viewer's guilds there", async () => {
    const site = await start();
    const officer = await open(site, "officer");
    const officerTwo = await open(site, "officerTwo");
    announce({ kind: "server", serverId: S1 });
    const got = await officer.next(isChange);
    expect(got.json).toEqual({ guildIds: [one.id] });
    await quiet(officerTwo);
  });

  it("sends all:true only to the owner of a listed server with no guild", async () => {
    const site = await start();
    const newOwner = await open(site, "newOwner");
    const owner = await open(site, "owner");
    const officer = await open(site, "officer");
    announce({ kind: "server", serverId: S3 });
    await newOwner.next(isAll);
    await quiet(owner);
    await quiet(officer);
  });

  it("never passes on a change from an unlisted server or its guild, even to that server's owner", async () => {
    const site = await start();
    const owner = await open(site, "owner");
    record(four.id);
    announce({ kind: "server", serverId: S4 });
    await quiet(owner);
  });

  it("drops a record event with no guild", async () => {
    const site = await start();
    const owner = await open(site, "owner");
    announce({ kind: "record", action: "person.forget", targetIds: [people.member.id] });
    await quiet(owner);
  });

  it("never sends a name, an action or a target id", async () => {
    const site = await start();
    const owner = await open(site, "owner");
    announce({ kind: "record", guildId: one.id, action: "guild.mapRole", targetIds: [people.officer.id, ROLE.officer] });
    announce({ kind: "server", serverId: S1 });
    await owner.next(isChange);
    await sleep(300);
    const raw = owner.raw();
    for (const p of Object.values(people)) {
      expect(raw).not.toContain(p.displayName);
      expect(raw).not.toContain(p.discordId);
      expect(raw).not.toContain(p.id);
    }
    expect(raw).not.toContain("guild.mapRole");
    expect(raw).not.toContain(ROLE.officer);
    expect(raw).not.toContain("Guild One");
    for (const e of owner.named("change")) {
      const keys = Object.keys(e.json as object);
      expect(keys.length === 1 && (keys[0] === "guildIds" || keys[0] === "all")).toBe(true);
    }
  });
});

describe("lineup drafts", () => {
  it("a draft's save reaches officers only; publishing, or any other change with it, reaches raiders too", async () => {
    const { setFeatures } = await import("@ready-check/core/features.js");
    const { prisma } = await import("@ready-check/core/db.js");
    setFeatures({ raidersOnSite: true });
    try {
      await prisma.guild.update({ where: { id: one.id }, data: { raidersSignIn: true } });
      const site = await start();
      const officer = await open(site, "officer");
      const member = await open(site, "member");
      expect(member.status).toBe(200);
      const lineup = (action: string) => announce({ kind: "record", guildId: one.id, action, targetIds: ["00000000-0000-4000-8000-0000000000bb"] });
      lineup("lineup.save");
      await officer.next(changeFor(one.id));
      await quiet(member);
      lineup("lineup.publish");
      await member.next(changeFor(one.id));
      await sleep(FAST.throttleMs * 2);
      const before = member.named("change").length;
      lineup("lineup.save");
      record(one.id);
      await member.next((e) => changeFor(one.id)(e) && member.named("change").length > before);
    } finally {
      setFeatures();
    }
  });
});

describe("coalescing and the throttle", () => {
  it("sends a burst within coalesceMs as one message, with the union of guild ids", async () => {
    const site = await start({ ...FAST, coalesceMs: 80, throttleMs: 1000 });
    const owner = await open(site, "owner");
    for (let i = 0; i < 10; i++) record(one.id);
    record(two.id);
    const got = await owner.next(isChange);
    expect(((got.json as { guildIds: string[] }).guildIds ?? []).sort()).toEqual([one.id, two.id].sort());
    await sleep(300);
    expect(owner.named("change")).toHaveLength(1);
  });

  it("sends the first change at once and merges the rest of a window into one trailing message", async () => {
    const site = await start({ ...FAST, coalesceMs: 10, throttleMs: 300 });
    const officer = await open(site, "officer");
    const started = Date.now();
    record(one.id);
    await officer.next(isChange);
    expect(Date.now() - started).toBeLessThan(200);
    record(one.id);
    await sleep(50);
    record(one.id);
    await officer.next(isChange, 1000, officer.events.indexOf(officer.named("change")[0]!) + 1);
    expect(officer.named("change")).toHaveLength(2);
  });

  it("gives at most 6 messages for 100 server events over five throttle windows (security's burst test)", async () => {
    const throttleMs = 200;
    const site = await start({ ...FAST, coalesceMs: 20, throttleMs });
    const officer = await open(site, "officer");
    const started = Date.now();
    for (let i = 0; i < 100; i++) {
      announce({ kind: "server", serverId: S1 });
      await sleep(10); // 100 events over about 1 second, five windows
    }
    const elapsed = Date.now() - started;
    await sleep(throttleMs * 2);
    const count = officer.named("change").length;
    expect(count).toBeGreaterThanOrEqual(2);
    // One at once, then at most one per window: 6 for exactly five windows
    // (the contract's 100 events over 10 s at 2 s), more only if the timers ran late.
    expect(count).toBeLessThanOrEqual(Math.max(6, Math.ceil(elapsed / throttleMs) + 1));
  });
});

describe("heartbeats", () => {
  it("sends a ping comment every heartbeatMs", async () => {
    const site = await start({ ...FAST, heartbeatMs: 80 });
    const s = await open(site, "officer");
    await sleep(500);
    expect(s.comments.filter((c) => c === "ping").length).toBeGreaterThanOrEqual(3);
  });
});

describe("closing", () => {
  it("closes with signed_out within 2 seconds when the person's sessions are ended", async () => {
    const site = await start({ ...FAST, heartbeatMs: 60_000 });
    const s = await open(site, "officer");
    await deleteSessionsFor(people.officer.id);
    await s.next(closedWith("signed_out"), 2000);
    await s.ended;
  });

  it("signing out one browser closes only that browser's streams", async () => {
    const site = await start({ ...FAST, heartbeatMs: 60_000 });
    const a = await cookieFor("officer");
    const b = await cookieFor("officer");
    const streamA = await openWith(site, a.cookie);
    const streamB = await openWith(site, b.cookie);
    await deleteSession(a.token);
    await streamA.next(closedWith("signed_out"), 2000);
    await sleep(200);
    expect(streamB.isEnded()).toBe(false);
    expect(streamB.named("closed")).toEqual([]);
    record(one.id);
    await streamB.next(changeFor(one.id));
  });

  it("closes with signed_out at a heartbeat once the session has expired, by the site's clock", async () => {
    const t0 = new Date("2026-12-01T12:00:00Z");
    clock = t0;
    const site = await start({ ...FAST, heartbeatMs: 100 });
    const { cookie } = await cookieFor("officer", t0);
    const s = await openWith(site, cookie);
    clock = new Date(t0.getTime() + 31 * 24 * 60 * 60 * 1000);
    await s.next(closedWith("signed_out"), 2000);
    await s.ended;
  });

  it("closes with not_allowed after the person loses their role", async () => {
    const site = await start({ ...FAST, heartbeatMs: 100 });
    const s = await open(site, "officer");
    directory.removeRole(S1, people.officer.discordId, ROLE.officer);
    await s.next(closedWith("not_allowed"), 2000);
    await s.ended;
  });

  it("closes with not_allowed at the next event, without waiting for a heartbeat", async () => {
    const site = await start({ ...FAST, heartbeatMs: 60_000 });
    const s = await open(site, "officer");
    directory.removeRole(S1, people.officer.discordId, ROLE.officer);
    announce({ kind: "server", serverId: S1 });
    await s.next(closedWith("not_allowed"), 2000);
  });

  it("removes nothing and throws nothing when the client goes away", async () => {
    const site = await start();
    const base = listenerCount();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await open(site, "officer");
    const t = await open(site, "owner");
    expect(listenerCount()).toBeLessThanOrEqual(base + 1); // one hub, not one listener per stream
    s.abort();
    t.abort();
    await sleep(100);
    record(one.id);
    announce({ kind: "server", serverId: S1 });
    await sleep(400);
    expect(logged).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    expect(listenerCount()).toBeLessThanOrEqual(base + 1);
  });

  it("the hub's listener goes when the site closes", async () => {
    const base = listenerCount();
    const site = await start();
    expect(listenerCount()).toBeLessThanOrEqual(base + 1);
    await site.close();
    running.splice(running.indexOf(site), 1);
    expect(listenerCount()).toBe(base);
  });
});

describe("a cold cache", () => {
  it("opens a stream while every server that would let them in is cold, silent until it warms", async () => {
    directory.setReady(S1, false);
    const site = await start();
    const s = await open(site, "officer");
    expect(s.status).toBe(200);
    record(one.id);
    await quiet(s);
    expect(s.isEnded()).toBe(false);
    directory.setReady(S1, true);
    announce({ kind: "server", serverId: S1 });
    await s.next(changeFor(one.id));
  });

  it("keeps a stream silent for a cold server's guild, then delivers once the cache warms", async () => {
    // The owner gets in through S2 while S1 is still cold.
    directory.setReady(S1, false);
    const site = await start();
    const s = await open(site, "owner");
    expect(s.status).toBe(200);
    record(one.id);
    await quiet(s);
    expect(s.isEnded()).toBe(false);
    directory.setReady(S1, true);
    announce({ kind: "server", serverId: S1 }); // the bot's "cache warmed" event
    await s.next((e) => changeFor(one.id)(e) || isAll(e));
  });

  it("an open stream stays open, silent, while its server goes cold, and still closes on sessionsEnded", async () => {
    const site = await start({ ...FAST, heartbeatMs: 80 });
    const s = await open(site, "officer");
    directory.setReady(S1, false);
    record(one.id);
    await quiet(s, 400);
    expect(s.named("closed")).toEqual([]);
    expect(s.isEnded()).toBe(false);
    await deleteSessionsFor(people.officer.id);
    await s.next(closedWith("signed_out"), 2000);
  });
});

describe("limits", () => {
  it("a 6th stream for one person replaces their oldest", async () => {
    const site = await start({ ...FAST, maxPerPerson: 5 });
    const mine: OpenStream[] = [];
    for (let i = 0; i < 5; i++) mine.push(await open(site, "officer"));
    const sixth = await open(site, "officer");
    expect(sixth.status).toBe(200);
    await mine[0]!.next(closedWith("replaced"));
    await mine[0]!.ended;
    for (const s of mine.slice(1)) expect(s.isEnded()).toBe(false);
  });

  it("past maxTotal, answers 503 busy with Retry-After 30; an abort frees a slot at once", async () => {
    const site = await start({ ...FAST, maxTotal: 3 });
    const a = await open(site, "officer");
    await open(site, "owner");
    await open(site, "leader");
    const busy = await open(site, "officerTwo");
    expect(busy.status).toBe(503);
    expect(busy.res.headers.get("retry-after")).toBe("30");
    expect(JSON.parse(busy.raw())).toEqual({ error: "busy" });
    a.abort();
    await sleep(150);
    expect((await open(site, "officerTwo")).status).toBe(200);
  });

  it("counts only streams past the guard: signed-out and refused requests never take a slot", async () => {
    const site = await start({ ...FAST, maxTotal: 1 });
    for (let i = 0; i < 3; i++) expect((await open(site)).status).toBe(401);
    expect((await open(site, "member")).status).toBe(403);
    expect((await open(site, "officer")).status).toBe(200);
  });

  it("has its own limit of 30 opens per 5 minutes per address, apart from the API's", async () => {
    const site = await start({ ...FAST, maxTotal: 500 });
    const { cookie } = await cookieFor("officer");
    for (let i = 0; i < 30; i++) {
      const s = await openWith(site, cookie);
      expect(s.status, `open ${i + 1}`).toBe(200);
      s.abort();
    }
    const over = await openWith(site, cookie);
    expect(over.status).toBe(429);
    // The pages' own API calls still work.
    const res = await fetch(`http://127.0.0.1:${site.port}/api/session`, { headers: { cookie } });
    expect(res.status).toBe(200);
  });
});

describe("shutdown", () => {
  it("close() tells every stream restarting, ends them, and doesn't wait on them", async () => {
    const site = await start({ ...FAST, heartbeatMs: 60_000 });
    const a = await open(site, "officer");
    const b = await open(site, "owner");
    const started = Date.now();
    await site.close();
    running.splice(running.indexOf(site), 1);
    expect(Date.now() - started).toBeLessThan(1000);
    await a.next(closedWith("restarting"));
    await b.next(closedWith("restarting"));
    await a.ended;
    await b.ended;
  });
});

describe("logging", () => {
  it("logs no cookie, id or name while streams come and go", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const warns = vi.spyOn(console, "warn").mockImplementation(() => {});
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const site = await start({ ...FAST, maxPerPerson: 1 });
    const { cookie, token } = await cookieFor("officer");
    const s = await openWith(site, cookie);
    await openWith(site, cookie); // replaces the first
    await s.ended;
    await deleteSessionsFor(people.officer.id);
    await sleep(200);
    const said = JSON.stringify([...errors.mock.calls, ...warns.mock.calls, ...logs.mock.calls, ...logged].map(String));
    expect(said).not.toContain(token);
    for (const p of Object.values(people)) {
      expect(said).not.toContain(p.id);
      expect(said).not.toContain(p.displayName);
    }
  });
});
