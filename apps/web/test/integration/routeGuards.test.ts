import { beforeEach, describe, expect, it } from "vitest";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { ROUTE_ACTIONS, guardedRoute } from "../../src/access.js";
import { makeGuild, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// D4, security's ask: the route table isn't only a list. Every route that
// isn't public answers 401 without a session, and 403 to someone the
// allowlist keeps out, whatever its handler would do.

const SERVER = "111111111111111111";
const guarded = Object.entries(ROUTE_ACTIONS).filter(([, action]) => action !== "public");

beforeEach(async () => {
  await resetForever();
});

function site() {
  const directory = new FakeSiteDirectory().nameServer(SERVER, "Main Server");
  return { directory, app: createSite({ directory, allowedServerIds: [SERVER], logError: () => {} }) };
}

const request = (key: string, cookie?: string) => {
  const [method, path] = key.split(" ") as [string, string];
  const headers: Record<string, string> = { origin: "http://localhost" };
  if (cookie) headers.cookie = cookie;
  // D5, security's D4 note 3: changes carry a body, as the pages send, so a
  // route that reads it before the guard would show here.
  if (method === "GET" || method === "HEAD") return { path, init: { method, headers } };
  headers["content-type"] = "application/json";
  const body = JSON.stringify({ serverId: SERVER, name: "Probe Guild", timezone: "UTC" });
  return { path, init: { method, headers, body } };
};

it("has guarded routes to check", () => {
  expect(guarded.length).toBeGreaterThan(0);
});

describe.each(guarded)("%s (%s)", (key) => {
  it("answers 401 signed_out without a session", async () => {
    const { app } = site();
    const { path, init } = request(key);
    const res = await app.request(path, init);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "signed_out" });
  });

  it("answers 403 to a signed-in person the allowlist keeps out", async () => {
    const { app, directory } = site();
    const raider = await makePerson({ discordId: "920000000000000001", displayName: "Rae Raider" });
    directory.join(SERVER, raider.discordId);
    const { token } = await createSession(raider.id);
    const { path, init } = request(key, `__Host-rc_session=${token}`);
    const res = await app.request(path, init);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_allowed", reason: "not_open" });
  });
});

describe("a route's own action, after site.enter", () => {
  const OTHER = "222222222222222222";
  const KEY = "GET /api/test-setup/:guildId";

  async function world() {
    const guildA = await makeGuild({ serverId: SERVER, name: "Guild A" });
    const guildB = await makeGuild({ serverId: OTHER, name: "Guild B" });
    const officerA = await makePerson({ discordId: "920000000000000002", displayName: "Officer A" });
    const officerB = await makePerson({ discordId: "920000000000000003", displayName: "Officer B" });
    await makeGuildRole(guildA, officerA, { roleId: "701", level: "OFFICER" });
    await makeGuildRole(guildB, officerB, { roleId: "702", level: "OFFICER" });
    const directory = new FakeSiteDirectory();
    directory.join(SERVER, officerA.discordId, ["701"]).join(SERVER, officerB.discordId);
    directory.join(OTHER, officerB.discordId, ["702"]);
    const app = createSite({
      directory,
      allowedServerIds: [SERVER, OTHER],
      logError: () => {},
      routes: (a) =>
        guardedRoute(a, "GET", "/api/test-setup/:guildId", (c) => c.json({ ok: true }), {
          table: { ...ROUTE_ACTIONS, [KEY]: "guild.viewSetup" },
          target: (c) => ({ guildId: c.req.param("guildId") }),
        }),
    });
    return { app, guildA, officerA, officerB };
  }
  const as = async (personId: string) => `__Host-rc_session=${(await createSession(personId)).token}`;

  it("lets in someone the action allows", async () => {
    const { app, guildA, officerA } = await world();
    const res = await app.request(`/api/test-setup/${guildA.id}`, { headers: { cookie: await as(officerA.id) } });
    expect(res.status).toBe(200);
  });

  it("refuses not_allowed someone who passes site.enter elsewhere but not the action", async () => {
    const { app, guildA, officerB } = await world();
    const res = await app.request(`/api/test-setup/${guildA.id}`, { headers: { cookie: await as(officerB.id) } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_allowed", reason: "not_allowed" });
  });
});
