import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { ROUTE_ACTIONS } from "../../src/access.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// D5 through the API: the setup page's routes. Each one is guarded (401,
// then 403, then 400), never answers 500 for a hostile id, never echoes a
// bad value, never shows a guild or role outside the guild named, and never
// lists a ghost. Mapping is idempotent, unmapping ends the former holders'
// sessions without the response waiting on it.

const S1 = "111111111111111111"; // listed: guild One, owned by the owner
const S2 = "222222222222222222"; // listed: guild Two
const S3 = "333333333333333333"; // listed: no guild, owned by the owner
const S4 = "444444444444444444"; // not listed: guild Four, owned by the owner
const ROLE = {
  leader: "500000000000000501",
  officer: "500000000000000502",
  raider: "500000000000000503",
  council: "500000000000000504",
  bot: "500000000000000505",
  everyone: S1,
  gone: "500000000000000509",
  two: "600000000000000601",
  four: "700000000000000701",
};
const MISSING_GUILD = "00000000-0000-4000-8000-000000000999";
const GHOST = "ghost:00000000-0000-4000-8000-000000000001";

type Who = "owner" | "leader" | "officer" | "member" | "twoOfficer";
let people: Record<Who, Person>;
let one: Guild;
let two: Guild;
let four: Guild;
let directory: FakeSiteDirectory;
let ended: ReturnType<typeof vi.fn>;
let logged: unknown[];

beforeEach(async () => {
  await resetForever();
  people = {
    owner: await makePerson({ discordId: "900000000000000001", displayName: "Owen Owner" }),
    leader: await makePerson({ discordId: "900000000000000002", displayName: "Lars Leader" }),
    officer: await makePerson({ discordId: "900000000000000003", displayName: "Olivia Officer" }),
    member: await makePerson({ discordId: "900000000000000004", displayName: "Mia Member" }),
    twoOfficer: await makePerson({ discordId: "900000000000000005", displayName: "Tess Two" }),
  };
  one = await makeGuild({ serverId: S1, name: "Guild One", timezone: "America/Chicago" });
  two = await makeGuild({ serverId: S2, name: "Guild Two" });
  four = await makeGuild({ serverId: S4, name: "Guild Four" });
  await makeGuildRole(one, people.leader, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(one, people.leader, { roleId: ROLE.officer, level: "OFFICER" });
  await makeGuildRole(two, people.leader, { roleId: ROLE.two, level: "OFFICER" });
  await makeGuildRole(four, people.owner, { roleId: ROLE.four, level: "GUILD_LEADER" });
  for (const p of [people.leader, people.officer, people.member]) await makeGuildMember(one, p);

  directory = new FakeSiteDirectory()
    .nameServer(S1, "Main Server")
    .nameServer(S2, "Second Server")
    .nameServer(S3, "New Server")
    .nameServer(S4, "Unlisted Server")
    .defineRole(S1, ROLE.leader, { position: 10 })
    .defineRole(S1, ROLE.officer, { position: 9 })
    .defineRole(S1, ROLE.council, { position: 8 })
    .defineRole(S1, ROLE.raider, { position: 5 })
    .defineRole(S1, ROLE.bot, { position: 4, managed: true })
    .defineRole(S1, ROLE.everyone, { position: 0, everyone: true })
    .defineRole(S2, ROLE.two, { position: 3 })
    .defineRole(S4, ROLE.four, { position: 3 })
    .nameRole(S1, ROLE.leader, "Guild Master")
    .nameRole(S1, ROLE.officer, "Officer")
    .nameRole(S1, ROLE.council, "Council")
    .nameRole(S1, ROLE.raider, "Raider")
    .nameRole(S1, ROLE.bot, "Some Bot")
    .nameRole(S1, ROLE.everyone, "@everyone")
    .nameRole(S2, ROLE.two, "Officer Two")
    .join(S1, people.owner.discordId)
    .setOwner(S1, people.owner.discordId)
    .join(S1, people.leader.discordId, [ROLE.leader, ROLE.raider])
    .join(S1, people.officer.discordId, [ROLE.officer, ROLE.raider])
    .join(S1, people.member.discordId, [ROLE.raider])
    .join(S1, people.twoOfficer.discordId, [ROLE.raider])
    .join(S2, people.twoOfficer.discordId, [ROLE.two])
    .join(S3, people.owner.discordId)
    .setOwner(S3, people.owner.discordId)
    .join(S4, people.owner.discordId, [ROLE.four])
    .setOwner(S4, people.owner.discordId);
  for (const p of Object.values(people)) directory.nameMember(S1, p.discordId, p.displayName);

  ended = vi.fn(async () => [] as string[]);
  logged = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

const site = (over: Record<string, unknown> = {}) =>
  createSite({
    directory,
    allowedServerIds: [S1, S2, S3],
    logError: (error: unknown) => logged.push(error),
    endSessionsIfRefused: ended,
    ...over,
  } as Parameters<typeof createSite>[0]);

const cookies = new Map<string, string>();
async function cookieFor(who: Who) {
  const { token } = await createSession(people[who].id);
  return `__Host-rc_session=${token}`;
}

async function call(
  app: ReturnType<typeof site>,
  method: string,
  path: string,
  options: { who?: Who; cookie?: string; body?: unknown; origin?: string } = {},
) {
  const headers: Record<string, string> = { origin: options.origin ?? "http://localhost" };
  const cookie = options.cookie ?? (options.who ? await cookieFor(options.who) : undefined);
  if (cookie) headers.cookie = cookie;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  }
  const res = await app.request(path, { method, headers, body });
  const raw = await res.text();
  let json: Record<string, unknown> | undefined;
  try {
    json = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
  } catch {
    json = undefined;
  }
  return { res, status: res.status, raw, json: json ?? {} };
}
void cookies;

const mapped = (guild: Guild) =>
  prisma.guildRole.findMany({ where: { guildId: guild.id }, orderBy: { roleId: "asc" }, select: { roleId: true, level: true } });
const endedIds = () => ended.mock.calls.flatMap((c) => [...(c[0] as Iterable<string>)]);

describe("the route table", () => {
  it.each([
    ["GET /api/setup", "site.enter"],
    ["GET /api/guilds/:guildId/setup", "guild.viewSetup"],
    ["GET /api/guilds/:guildId/roles/:roleId/holders", "guild.viewSetup"],
    ["GET /api/guilds/:guildId/roles/:roleId/unmap-preview", "guild.viewSetup"],
    ["POST /api/guilds", "guild.create"],
    ["PATCH /api/guilds/:guildId", "guild.editBasics"],
    ["PUT /api/guilds/:guildId/leader-roles/:roleId", "guild.mapLeaderRole"],
    ["DELETE /api/guilds/:guildId/leader-roles/:roleId", "guild.mapLeaderRole"],
    ["PUT /api/guilds/:guildId/officer-roles/:roleId", "guild.mapOfficerRole"],
    ["DELETE /api/guilds/:guildId/officer-roles/:roleId", "guild.mapOfficerRole"],
  ])("names %s as %s", (key, action) => {
    expect(ROUTE_ACTIONS[key]).toBe(action);
  });
});

describe("GET /api/setup", () => {
  type SetupServer = { id: string; name: string; icon: string | null; youOwn: boolean; guilds: { id: string; name: string; yourStanding: string }[] };
  const servers = async (who: Who, app = site()) => {
    const { status, json } = await call(app, "GET", "/api/setup", { who });
    expect(status).toBe(200);
    return ((json.servers as SetupServer[]) ?? []).sort((a, b) => a.id.localeCompare(b.id));
  };

  it("shows the owner their listed servers, with guilds or none yet, but never an unlisted one", async () => {
    expect(await servers("owner")).toEqual([
      { id: S1, name: "Main Server", icon: null, youOwn: true, guilds: [{ id: one.id, name: "Guild One", yourStanding: "OWNER" }] },
      { id: S3, name: "New Server", icon: null, youOwn: true, guilds: [] },
    ]);
  });

  it("shows a guild leader and an officer their guild and standing", async () => {
    expect(await servers("leader")).toEqual([
      { id: S1, name: "Main Server", icon: null, youOwn: false, guilds: [{ id: one.id, name: "Guild One", yourStanding: "GUILD_LEADER" }] },
    ]);
    expect(await servers("officer")).toEqual([
      { id: S1, name: "Main Server", icon: null, youOwn: false, guilds: [{ id: one.id, name: "Guild One", yourStanding: "OFFICER" }] },
    ]);
  });

  it("shows an officer of another server only that server, not one they're merely a member of", async () => {
    expect(await servers("twoOfficer")).toEqual([
      { id: S2, name: "Second Server", icon: null, youOwn: false, guilds: [{ id: two.id, name: "Guild Two", yourStanding: "OFFICER" }] },
    ]);
  });

  it("leaves out a cold server", async () => {
    directory.setReady(S3, false);
    expect((await servers("owner")).map((s) => s.id)).toEqual([S1]);
  });

  it("refuses a member with 403 not_open, and the signed-out with 401", async () => {
    expect((await call(site(), "GET", "/api/setup", { who: "member" })).json).toEqual({ error: "not_allowed", reason: "not_open" });
    expect((await call(site(), "GET", "/api/setup")).status).toBe(401);
  });

  it("is never cached", async () => {
    const { res } = await call(site(), "GET", "/api/setup", { who: "owner" });
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("GET /api/guilds/:guildId/setup", () => {
  type Setup = {
    guild: Record<string, unknown>;
    can: { mapLeaderRoles: boolean; mapOfficerRoles: boolean };
    mappings: { leader: { roleId: string; name: string | null; holders: number }[]; officer: { roleId: string; name: string | null; holders: number }[] };
    roles: { id: string; name: string; position: number; mappable: boolean; reason?: string; mappedAs?: string; youHold: boolean }[];
  };
  const setup = async (who: Who, guildId = one.id, app = site()) => {
    const r = await call(app, "GET", `/api/guilds/${guildId}/setup`, { who });
    return { ...r, body: r.json as unknown as Setup };
  };

  it("shows a guild leader the guild, what they can change, the mappings with counts, and the roles", async () => {
    const { status, body, raw } = await setup("leader");
    expect(status).toBe(200);
    expect(body.guild).toEqual({ id: one.id, name: "Guild One", timezone: "America/Chicago", serverId: S1, serverName: "Main Server", setupStep: null });
    expect(body.can).toEqual({ mapLeaderRoles: true, mapOfficerRoles: true, editSettings: true, manageTeams: true, editPosts: true, raiderSignIn: true });
    expect(body.mappings.leader).toEqual([{ roleId: ROLE.leader, name: "Guild Master", holders: 1 }]);
    expect(body.mappings.officer).toEqual([{ roleId: ROLE.officer, name: "Officer", holders: 1 }]);
    // Counts only: no member's name appears anywhere in it.
    for (const p of Object.values(people)) expect(raw).not.toContain(p.displayName);
  });

  it("lists the server's roles highest first, greying out @everyone and bot roles with the reason", async () => {
    const { body } = await setup("leader");
    expect(body.roles.map((r) => r.id)).toEqual([ROLE.leader, ROLE.officer, ROLE.council, ROLE.raider, ROLE.bot, ROLE.everyone]);
    const byId = Object.fromEntries(body.roles.map((r) => [r.id, r]));
    expect(byId[ROLE.everyone]).toMatchObject({ mappable: false, reason: "everyone" });
    expect(byId[ROLE.bot]).toMatchObject({ mappable: false, reason: "managed" });
    expect(byId[ROLE.council]).toMatchObject({ name: "Council", mappable: true });
    expect(byId[ROLE.council]!.mappedAs).toBeUndefined();
    expect(byId[ROLE.leader]).toMatchObject({ mappedAs: "GUILD_LEADER" });
    expect(byId[ROLE.officer]).toMatchObject({ mappedAs: "OFFICER" });
  });

  it("says which roles the viewer holds", async () => {
    const { body } = await setup("leader");
    const held = body.roles.filter((r) => r.youHold).map((r) => r.id).sort();
    expect(held).toEqual([ROLE.leader, ROLE.raider].sort());
    expect(body.roles.every((r) => typeof r.youHold === "boolean")).toBe(true);
  });

  it("tells the owner they can map leader roles but not officer roles", async () => {
    const { status, body } = await setup("owner");
    expect(status).toBe(200);
    expect(body.can).toEqual({ mapLeaderRoles: true, mapOfficerRoles: false, editSettings: false, manageTeams: false, editPosts: false, raiderSignIn: false });
  });

  it("lets an officer look, without changing anything", async () => {
    const { status, body } = await setup("officer");
    expect(status).toBe(200);
    expect(body.can).toEqual({ mapLeaderRoles: false, mapOfficerRoles: false, editSettings: false, manageTeams: true, editPosts: true, raiderSignIn: true });
  });

  it("shows a mapped role Discord has deleted with no name and no holders", async () => {
    await makeGuildRole(one, people.leader, { roleId: ROLE.gone, level: "OFFICER" });
    const { body } = await setup("leader");
    expect(body.mappings.officer).toContainEqual({ roleId: ROLE.gone, name: null, holders: 0 });
  });

  it("never counts a ghost among a role's holders", async () => {
    directory.join(S1, GHOST, [ROLE.officer]);
    const { body } = await setup("leader");
    expect(body.mappings.officer).toContainEqual({ roleId: ROLE.officer, name: "Officer", holders: 1 });
  });

  it("refuses a member (not_open) and an officer of another guild (not_allowed)", async () => {
    expect((await setup("member")).json).toEqual({ error: "not_allowed", reason: "not_open" });
    const other = await setup("twoOfficer");
    expect(other.status).toBe(403);
    expect(other.json).toEqual({ error: "not_allowed", reason: "not_allowed" });
  });

  it.each([
    ["not a UUID", "not-a-uuid"],
    ["an SQL fragment", "1'%20OR%20'1'='1"],
    ["a guild that doesn't exist", MISSING_GUILD],
    ["the nil UUID", "00000000-0000-0000-0000-000000000000"],
    ["a very long id", "a".repeat(2000)],
  ])("answers 403, never 500, for %s", async (_what, guildId) => {
    const { status, json, raw } = await setup("leader", guildId);
    expect(status).toBe(403);
    expect(json.error).toBe("not_allowed");
    expect(raw).not.toContain(guildId);
    expect(logged).toEqual([]);
  });

  it("never shows a guild in a server that isn't listed, even to its server owner", async () => {
    const { status } = await setup("owner", four.id);
    expect(status).toBe(403);
  });

  it("answers 403 starting while the guild's server is cold", async () => {
    directory.setReady(S1, false);
    directory.setReady(S3, false);
    expect((await setup("leader")).json).toEqual({ error: "not_allowed", reason: "starting" });
  });
});

describe("GET /api/guilds/:guildId/roles/:roleId/holders", () => {
  const holders = (who: Who, roleId: string, guildId = one.id, app = site()) =>
    call(app, "GET", `/api/guilds/${guildId}/roles/${roleId}/holders`, { who });
  const names = (json: Record<string, unknown>) => (json.holders as { displayName: string }[]).map((h) => h.displayName);

  it("lists a mapped role's holders by name", async () => {
    const { status, json } = await holders("leader", ROLE.officer);
    expect(status).toBe(200);
    expect(names(json)).toEqual(["Olivia Officer"]);
    expect(json.more).toBe(0);
  });

  it("is open to an officer, who may view setup", async () => {
    expect((await holders("officer", ROLE.leader)).status).toBe(200);
  });

  it.each([
    ["an unmapped role", ROLE.raider],
    ["@everyone", ROLE.everyone],
    ["another guild's mapped role", ROLE.two],
    ["a role from an unlisted server's guild", ROLE.four],
    ["a role that doesn't exist", "500000000000000999"],
  ])("answers 404 not_found for %s, listing nobody", async (_what, roleId) => {
    const { status, json, raw } = await holders("leader", roleId);
    expect(status).toBe(404);
    expect(json).toEqual({ error: "not_found" });
    for (const p of Object.values(people)) expect(raw).not.toContain(p.displayName);
  });

  it("answers 404 for a role mapped by another guild in the same server", async () => {
    const sibling = await makeGuild({ serverId: S1, name: "Sibling" });
    await makeGuildRole(sibling, people.leader, { roleId: ROLE.raider, level: "OFFICER" });
    expect((await holders("leader", ROLE.raider)).status).toBe(404);
  });

  it("never lists a ghost, even if the directory does", async () => {
    class Leaky extends FakeSiteDirectory {}
    const leaky = Object.assign(Object.create(Leaky.prototype), directory) as FakeSiteDirectory;
    leaky.holders = (serverId: string, roleId: string) => [
      ...directory.holders(serverId, roleId),
      { discordId: GHOST, displayName: "Ghost Raider" },
    ];
    const { json, raw } = await holders("leader", ROLE.officer, one.id, site({ directory: leaky }));
    expect(names(json)).toEqual(["Olivia Officer"]);
    expect(raw).not.toContain("Ghost Raider");
  });

  it("caps the list at 50 names and says how many more", async () => {
    for (let i = 0; i < 60; i++) {
      const id = `8000000000000${String(i).padStart(5, "0")}`;
      directory.join(S1, id, [ROLE.council]).nameMember(S1, id, `Raider ${i}`);
    }
    await makeGuildRole(one, people.leader, { roleId: ROLE.council, level: "OFFICER" });
    const { json } = await holders("leader", ROLE.council);
    expect(names(json)).toHaveLength(50);
    expect(json.more).toBe(10);
  });

  it("answers 400 for a malformed role id, without echoing it", async () => {
    const { status, json, raw } = await holders("leader", "%3Cscript%3E");
    expect(status).toBe(400);
    expect(json).toMatchObject({ error: "invalid", field: "roleId" });
    expect(raw).not.toContain("script");
  });

  it("checks access before the role id: a member gets 403, not 400 or 404", async () => {
    expect((await holders("member", "not-a-role")).status).toBe(403);
    expect((await holders("member", ROLE.officer)).status).toBe(403);
  });
});

describe("GET /api/guilds/:guildId/roles/:roleId/unmap-preview", () => {
  const preview = (who: Who, roleId: string, app = site()) => call(app, "GET", `/api/guilds/${one.id}/roles/${roleId}/unmap-preview`, { who });

  it("says how many would lose access, whether that includes you, and whether it's the last leader role", async () => {
    const { status, json } = await preview("leader", ROLE.officer);
    expect(status).toBe(200);
    expect(json).toEqual({ losesAccess: 1, includesYou: false, leavesNoLeaderRole: false });
  });

  it("includes you when it would lock you out", async () => {
    const { json } = await preview("leader", ROLE.leader);
    expect(json).toEqual({ losesAccess: 1, includesYou: true, leavesNoLeaderRole: true });
  });

  it("never names anyone", async () => {
    const { raw } = await preview("leader", ROLE.officer);
    for (const p of Object.values(people)) {
      expect(raw).not.toContain(p.displayName);
      expect(raw).not.toContain(p.id);
      expect(raw).not.toContain(p.discordId);
    }
  });

  it("answers 404 for a role the guild doesn't map", async () => {
    expect((await preview("leader", ROLE.raider)).json).toEqual({ error: "not_found" });
    expect((await preview("leader", ROLE.two)).status).toBe(404);
  });

  it("changes nothing", async () => {
    await preview("leader", ROLE.leader);
    expect(await mapped(one)).toHaveLength(2);
    expect(ended).not.toHaveBeenCalled();
  });
});

describe("POST /api/guilds", () => {
  const create = (who: Who | undefined, body: unknown, app = site()) => call(app, "POST", "/api/guilds", { who, body });

  it("lets the owner create a guild in a listed server with none", async () => {
    const { status, json } = await create("owner", { serverId: S3, name: " New  Guild ", timezone: "europe/london" });
    expect(status).toBe(201);
    expect(json.guild).toMatchObject({ name: "New Guild", timezone: "Europe/London", serverId: S3 });
    expect(await prisma.guild.count({ where: { serverId: S3 } })).toBe(1);
  });

  it("answers 401 when signed out", async () => {
    expect((await create(undefined, { serverId: S3, name: "New Guild", timezone: "UTC" })).status).toBe(401);
  });

  it.each([
    ["an unlisted server", { serverId: S4, name: "New Guild", timezone: "UTC" }],
    ["an unknown server", { serverId: "999999999999999999", name: "New Guild", timezone: "UTC" }],
    ["a malformed server id", { serverId: "<script>", name: "New Guild", timezone: "UTC" }],
    ["no server id", { name: "New Guild", timezone: "UTC" }],
    ["a number for a server id", { serverId: 333333333333333333, name: "New Guild", timezone: "UTC" }],
    ["a body that isn't JSON", "{not json"],
    ["an array", [S3]],
  ])("answers 403, not 400, for %s", async (_what, body) => {
    const { status, raw } = await create("owner", body);
    expect(status).toBe(403);
    expect(raw).not.toContain("<script>");
    expect(await prisma.guild.count({ where: { serverId: { in: [S3, S4] } } })).toBe(1);
  });

  it("refuses a guild leader who doesn't own the server", async () => {
    expect((await create("leader", { serverId: S1, name: "Another", timezone: "UTC" })).status).toBe(403);
  });

  it.each([
    ["name", { name: "A", timezone: "UTC" }],
    ["name", { name: "Night\u202eWatch", timezone: "UTC" }],
    ["name", { name: 42, timezone: "UTC" }],
    ["name", { timezone: "UTC" }],
    ["timezone", { name: "New Guild", timezone: "Mars/Olympus" }],
    ["timezone", { name: "New Guild" }],
  ])("answers 400 invalid for a bad %s, without echoing it", async (field, rest) => {
    const { status, json, raw } = await create("owner", { serverId: S3, ...rest });
    expect(status).toBe(400);
    expect(json).toEqual({ error: "invalid", field });
    expect(raw).not.toContain("Mars");
    expect(raw).not.toContain("Night");
    expect(await prisma.guild.count({ where: { serverId: S3 } })).toBe(0);
  });

  it("answers 409 name_taken for a name in use in that server, ignoring capitals", async () => {
    const { status, json } = await create("owner", { serverId: S1, name: "GUILD ONE", timezone: "UTC" });
    expect(status).toBe(409);
    expect(json).toEqual({ error: "name_taken" });
  });

  it("is refused by the origin guard from another site, before anything else", async () => {
    const r = await call(site(), "POST", "/api/guilds", {
      who: "owner",
      body: { serverId: S3, name: "New Guild", timezone: "UTC" },
      origin: "https://evil.example",
    });
    expect(r.status).toBe(403);
    expect(await prisma.guild.count({ where: { serverId: S3 } })).toBe(0);
  });
});

describe("PATCH /api/guilds/:guildId", () => {
  const patch = (who: Who, body: unknown, guildId = one.id) => call(site(), "PATCH", `/api/guilds/${guildId}`, { who, body });

  it.each(["owner", "leader"] as const)("lets the %s fix the name and timezone", async (who) => {
    const { status, json } = await patch(who, { name: "Guild Uno", timezone: "UTC" });
    expect(status).toBe(200);
    expect(json.guild).toMatchObject({ id: one.id, name: "Guild Uno", timezone: "UTC" });
  });

  it("refuses an officer", async () => {
    expect((await patch("officer", { name: "Guild Uno" })).status).toBe(403);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: one.id } })).name).toBe("Guild One");
  });

  it("answers 400 for a bad timezone and 409 for a taken name", async () => {
    expect((await patch("leader", { timezone: "Mars/Olympus" })).json).toEqual({ error: "invalid", field: "timezone" });
    await makeGuild({ serverId: S1, name: "Taken" });
    expect((await patch("leader", { name: "taken" })).json).toEqual({ error: "name_taken" });
  });

  it("answers 409 nights_wont_move, saying which night, when a coming night can't keep its local time", async () => {
    const team = await makeForeverTeam(one, { name: "Main Raid" });
    // A one-off tomorrow at 10:00 AM Central would be in the past in Tokyo.
    const soon = new Date(Date.now() + 2 * 3_600_000);
    await prisma.raidNight.create({ data: { guildId: one.id, teamId: team.id, date: new Date(`${soon.toISOString().slice(0, 10)}T00:00:00Z`), startsAt: soon, weekStart: new Date(0) } });
    const answer = await patch("leader", { timezone: "Pacific/Kiritimati" });
    expect(answer.status).toBe(409);
    expect(answer.json).toMatchObject({ error: "nights_wont_move", team: "Main Raid" });
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: one.id } })).timezone).toBe("America/Chicago");
  });

  it("answers 403 for a malformed or unknown guild id", async () => {
    expect((await patch("leader", { name: "Guild Uno" }, "not-a-uuid")).status).toBe(403);
    expect((await patch("leader", { name: "Guild Uno" }, MISSING_GUILD)).status).toBe(403);
  });

  it("never changes a guild in an unlisted server", async () => {
    expect((await patch("owner", { name: "Renamed" }, four.id)).status).toBe(403);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: four.id } })).name).toBe("Guild Four");
  });
});

describe("PUT and DELETE a role mapping", () => {
  const put = (who: Who, level: "leader" | "officer", roleId: string, app = site(), guildId = one.id) =>
    call(app, "PUT", `/api/guilds/${guildId}/${level}-roles/${roleId}`, { who, body: {} });
  const del = (who: Who, level: "leader" | "officer", roleId: string, app = site(), guildId = one.id) =>
    call(app, "DELETE", `/api/guilds/${guildId}/${level}-roles/${roleId}`, { who });
  const audits = () => prisma.auditLog.count();

  it("PUT maps a role and answers 200; again, 200 with no second audit row", async () => {
    const app = site();
    expect((await put("leader", "officer", ROLE.council, app)).status).toBe(200);
    expect((await put("leader", "officer", ROLE.council, app)).status).toBe(200);
    expect(await mapped(one)).toContainEqual({ roleId: ROLE.council, level: "OFFICER" });
    expect(await audits()).toBe(1);
  });

  it("DELETE unmaps and answers 204; again, 204 with no second audit row", async () => {
    const app = site();
    const first = await del("leader", "officer", ROLE.officer, app);
    expect(first.status).toBe(204);
    expect(first.raw).toBe("");
    expect((await del("leader", "officer", ROLE.officer, app)).status).toBe(204);
    expect(await mapped(one)).toEqual([{ roleId: ROLE.leader, level: "GUILD_LEADER" }]);
    expect(await audits()).toBe(1);
  });

  it("Undo is the inverse call: PUT after DELETE restores the mapping", async () => {
    const app = site();
    await del("leader", "officer", ROLE.officer, app);
    await put("leader", "officer", ROLE.officer, app);
    expect(await mapped(one)).toContainEqual({ roleId: ROLE.officer, level: "OFFICER" });
  });

  it("DELETE at the other level leaves the mapping alone", async () => {
    expect((await del("leader", "leader", ROLE.officer)).status).toBe(204);
    expect(await mapped(one)).toContainEqual({ roleId: ROLE.officer, level: "OFFICER" });
    expect(await audits()).toBe(0);
  });

  it("lets the owner map and unmap leader roles, but not officer roles", async () => {
    expect((await put("owner", "leader", ROLE.council)).status).toBe(200);
    expect((await put("owner", "officer", ROLE.raider)).json).toEqual({ error: "not_allowed", reason: "not_allowed" });
    expect((await del("owner", "officer", ROLE.officer)).status).toBe(403);
    expect(await mapped(one)).toContainEqual({ roleId: ROLE.officer, level: "OFFICER" });
  });

  it("refuses an officer at either level", async () => {
    expect((await put("officer", "officer", ROLE.council)).status).toBe(403);
    expect((await put("officer", "leader", ROLE.council)).status).toBe(403);
    expect((await del("officer", "officer", ROLE.officer)).status).toBe(403);
    expect(await audits()).toBe(0);
  });

  it("moves a role between levels for a guild leader, and ends its former holders' sessions if refused", async () => {
    expect((await put("leader", "leader", ROLE.officer)).status).toBe(200);
    expect(await mapped(one)).toContainEqual({ roleId: ROLE.officer, level: "GUILD_LEADER" });
    expect((await put("leader", "officer", ROLE.officer)).status).toBe(200);
    expect(await mapped(one)).toContainEqual({ roleId: ROLE.officer, level: "OFFICER" });
    await vi.waitFor(() => expect(endedIds()).toContain(people.officer.id));
  });

  it("refuses the owner's move of an officer role up to leader with 403, not 500", async () => {
    const { status, json } = await put("owner", "leader", ROLE.officer);
    expect(status).toBe(403);
    expect(json).toEqual({ error: "not_allowed", reason: "not_allowed" });
    expect(await mapped(one)).toContainEqual({ roleId: ROLE.officer, level: "OFFICER" });
    expect(logged).toEqual([]);
  });

  it.each([
    ["@everyone", ROLE.everyone, "everyone"],
    ["a bot's role", ROLE.bot, "managed"],
    ["a role the server doesn't have", "500000000000000999", "missing"],
    ["another server's role", ROLE.two, "missing"],
  ])("answers 422 not_mappable for %s", async (_what, roleId, reason) => {
    const { status, json } = await put("leader", "officer", roleId);
    expect(status).toBe(422);
    expect(json).toEqual({ error: "not_mappable", reason });
    expect(await audits()).toBe(0);
  });

  it("unmaps a role Discord has deleted", async () => {
    await makeGuildRole(one, people.leader, { roleId: ROLE.gone, level: "OFFICER" });
    expect((await del("leader", "officer", ROLE.gone)).status).toBe(204);
    expect((await mapped(one)).map((r) => r.roleId)).not.toContain(ROLE.gone);
  });

  it("ends the former holders' sessions after an unmap", async () => {
    await del("leader", "officer", ROLE.officer);
    await vi.waitFor(() => expect(endedIds()).toContain(people.officer.id));
    const [, options] = ended.mock.calls[0]!;
    expect(options).toMatchObject({ directory, allowedServerIds: [S1, S2, S3] });
  });

  it("doesn't wait on ending sessions, and a failure there only logs, without names", async () => {
    let finish: () => void = () => {};
    const slow = vi.fn(
      () => new Promise<string[]>((_resolve, reject) => (finish = () => reject(new Error("Olivia Officer 900000000000000003")))),
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = site({ endSessionsIfRefused: slow });
    const { status } = await del("leader", "officer", ROLE.officer, app);
    expect(status).toBe(204);
    await vi.waitFor(() => expect(slow).toHaveBeenCalled());
    finish();
    await new Promise((r) => setTimeout(r, 50));
    const said = JSON.stringify([...errors.mock.calls, ...logged].map((c) => String(c)));
    expect(said).not.toContain("Olivia");
    expect(said).not.toContain("900000000000000003");
    // And the site keeps answering.
    expect((await call(app, "GET", "/api/setup", { who: "leader" })).status).toBe(200);
  });

  it("answers 400 for a malformed role id, after the guard, without echoing it", async () => {
    const bad = await put("leader", "officer", "%3Cimg%3E");
    expect(bad.status).toBe(400);
    expect(bad.json).toMatchObject({ error: "invalid", field: "roleId" });
    expect(bad.raw).not.toContain("img");
    expect((await put("member", "officer", "%3Cimg%3E")).status).toBe(403);
    expect((await call(site(), "PUT", `/api/guilds/${one.id}/officer-roles/%3Cimg%3E`, { body: {} })).status).toBe(401);
  });

  it("answers 403 for a malformed or unknown guild id, never 500", async () => {
    for (const guildId of ["not-a-uuid", MISSING_GUILD]) {
      expect((await put("leader", "officer", ROLE.council, site(), guildId)).status).toBe(403);
      expect((await del("leader", "officer", ROLE.officer, site(), guildId)).status).toBe(403);
    }
    expect(logged).toEqual([]);
  });

  it("can't reach another guild's role through this guild's id", async () => {
    // Guild Two's officer role, unmapped through guild One's route, stays.
    expect((await del("leader", "officer", ROLE.two)).status).toBe(204);
    expect(await mapped(two)).toEqual([{ roleId: ROLE.two, level: "OFFICER" }]);
  });

  it("never changes a guild in an unlisted server, even for its owner", async () => {
    expect((await put("owner", "leader", ROLE.four, site(), four.id)).status).toBe(403);
    expect((await del("owner", "leader", ROLE.four, site(), four.id)).status).toBe(403);
    expect(await mapped(four)).toEqual([{ roleId: ROLE.four, level: "GUILD_LEADER" }]);
  });

  it("is refused by the origin guard from another site", async () => {
    const r = await call(site(), "PUT", `/api/guilds/${one.id}/officer-roles/${ROLE.council}`, {
      who: "leader",
      body: {},
      origin: "https://evil.example",
    });
    expect(r.status).toBe(403);
    expect(await audits()).toBe(0);
  });

  it("after unmapping your own access, Undo answers 401", async () => {
    // With the real ending of sessions, and guild One's server the only one listed.
    const app = createSite({ directory, allowedServerIds: [S1], logError: () => {} });
    const cookie = await cookieFor("leader");
    expect((await call(app, "DELETE", `/api/guilds/${one.id}/leader-roles/${ROLE.leader}`, { cookie })).status).toBe(204);
    await vi.waitFor(async () => expect(await prisma.session.count({ where: { personId: people.leader.id } })).toBe(0));
    const undo = await call(app, "PUT", `/api/guilds/${one.id}/leader-roles/${ROLE.leader}`, { cookie, body: {} });
    expect(undo.status).toBe(401);
    expect(await mapped(one)).not.toContainEqual({ roleId: ROLE.leader, level: "GUILD_LEADER" });
  });
});
