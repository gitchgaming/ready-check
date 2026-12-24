import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { allowedOrigin, originGuard } from "../../src/guards.js";

// D3: a request that changes something must come from this site. With an
// Origin header it must match exactly; without one, only the browser's own
// Sec-Fetch-Site: same-origin lets it through.

const SITE = "https://ready-check-staging.up.railway.app";

function app(siteOrigin?: string) {
  const a = new Hono();
  a.use(originGuard(siteOrigin));
  a.get("/origin", (c) => c.text(allowedOrigin(c, siteOrigin)));
  a.on(["POST", "PUT", "PATCH", "DELETE", "GET", "HEAD", "OPTIONS"], "/thing", (c) => c.json({ ok: true }));
  return a;
}

const send = (a: Hono, method: string, headers: Record<string, string> = {}) =>
  a.request("https://ready-check-staging.up.railway.app/thing", { method, headers });

describe("allowedOrigin", () => {
  it("is the site's own origin when given", async () => {
    expect(await (await app(SITE).request("http://localhost:4100/origin")).text()).toBe(SITE);
  });

  it("is the request's origin otherwise", async () => {
    expect(await (await app().request("http://localhost:4100/origin")).text()).toBe("http://localhost:4100");
  });
});

describe("originGuard", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE"])("lets %s from the site's origin through", async (method) => {
    expect((await send(app(SITE), method, { origin: SITE })).status).toBe(200);
  });

  it.each([
    ["another site", "https://evil.example.com"],
    ["a subdomain", "https://evil.ready-check-staging.up.railway.app"],
    ["a parent domain", "https://up.railway.app"],
    ["http instead of https", "http://ready-check-staging.up.railway.app"],
    ["another port", "https://ready-check-staging.up.railway.app:8443"],
    ["a trailing slash", `${SITE}/`],
    ["a path", `${SITE}/guilds`],
    ["the null origin", "null"],
    ["an empty origin", ""],
  ])("refuses a POST from %s", async (_what, origin) => {
    const res = await send(app(SITE), "POST", { origin, "sec-fetch-site": "same-origin" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "cross_site" });
  });

  it.each(["PUT", "PATCH", "DELETE"])("refuses a cross-site %s", async (method) => {
    expect((await send(app(SITE), method, { origin: "https://evil.example.com" })).status).toBe(403);
  });

  it("trusts a matching Origin whatever Sec-Fetch-Site says", async () => {
    expect((await send(app(SITE), "POST", { origin: SITE, "sec-fetch-site": "cross-site" })).status).toBe(200);
  });

  it("lets a POST with no Origin through only when the browser says same-origin", async () => {
    expect((await send(app(SITE), "POST", { "sec-fetch-site": "same-origin" })).status).toBe(200);
  });

  it.each([
    ["no Sec-Fetch-Site either", {}],
    ["same-site", { "sec-fetch-site": "same-site" }],
    ["cross-site", { "sec-fetch-site": "cross-site" }],
    ["none (typed in the address bar)", { "sec-fetch-site": "none" }],
    ["an unknown value", { "sec-fetch-site": "Same-Origin" }],
  ])("refuses a POST with no Origin and %s", async (_what, headers) => {
    expect((await send(app(SITE), "POST", headers as Record<string, string>)).status).toBe(403);
  });

  it.each(["GET", "HEAD", "OPTIONS"])("never stops a %s, from anywhere", async (method) => {
    const res = await send(app(SITE), method, { origin: "https://evil.example.com", "sec-fetch-site": "cross-site" });
    expect(res.status).toBe(200);
  });

  it("without a site origin, matches the request's own origin", async () => {
    const a = app();
    expect((await a.request("http://localhost:4100/thing", { method: "POST", headers: { origin: "http://localhost:4100" } })).status).toBe(200);
    expect((await a.request("http://localhost:4100/thing", { method: "POST", headers: { origin: "http://localhost:4101" } })).status).toBe(403);
  });

  it("with a site origin, refuses the request's own origin when it differs (a direct hit on the port)", async () => {
    const res = await app(SITE).request("http://localhost:4100/thing", { method: "POST", headers: { origin: "http://localhost:4100" } });
    expect(res.status).toBe(403);
  });
});
