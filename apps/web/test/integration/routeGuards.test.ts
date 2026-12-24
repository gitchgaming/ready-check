import { beforeEach, describe, expect, it } from "vitest";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { ROUTE_ACTIONS } from "../../src/access.js";
import { makePerson, resetForever } from "../../../../test/forever.js";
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
  return { path, init: { method, headers } };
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
