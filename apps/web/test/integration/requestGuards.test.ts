import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { createSite, type SiteOptions } from "../../src/app.js";
import type { DiscordOAuth } from "../../src/auth/oauth.js";
import { SIGN_IN_LIMIT } from "../../src/auth/routes.js";
import { SECURITY_HEADERS } from "../../src/headers.js";
import { API_LIMIT } from "../../src/rateLimit.js";
import { resetForever } from "../../../../test/forever.js";

// D3, end to end: the origin guard on every request that changes something,
// the API's rate limit with Retry-After, IPv6 /64s sharing a limit, the
// order of checks, and nothing secret in any log.

const SITE = "https://ready-check-staging.up.railway.app";
const T0 = new Date("2027-01-04T18:00:00Z");
const CONFIG = { clientId: "111111111111111111", clientSecret: "client-secret-value", redirectUri: `${SITE}/auth/callback` };
const ANA = { id: "123456789012345678", username: "ana", globalName: "Ana" };
const CODE = "discord-code-value";
const ACCESS = "discord-access-token-value";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

let clock: Date;
const discord: DiscordOAuth = {
  exchangeCode: async () => ({ accessToken: ACCESS }),
  fetchUser: async () => ANA,
  revoke: async () => {},
};

function site(options: SiteOptions = {}) {
  return createSite({
    siteOrigin: SITE,
    auth: { config: CONFIG, discord, now: () => clock },
    logError: () => {},
    routes: (app) => {
      app.post("/api/test-change", (c) => c.json({ changed: true }));
      app.post("/test-change", (c) => c.json({ changed: true }));
    },
    ...options,
  });
}

const from = (address: string, headers: Record<string, string> = {}) => ({ headers: { "x-forwarded-for": address, ...headers } });
const sameOrigin = { origin: SITE };
const crossSite = { origin: "https://evil.example.com" };

beforeEach(async () => {
  await resetForever();
  clock = T0;
  return () => vi.restoreAllMocks();
});

async function signIn(app: ReturnType<typeof site>, address = "203.0.113.50") {
  const start = await app.request("/auth/signin?next=/guilds%3Fsecret-query%3D1", from(address));
  const oauth = start.headers.getSetCookie().find((c) => c.startsWith("__Host-rc_oauth="))!.split(";")[0]!;
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const verifier = JSON.parse(Buffer.from(oauth.split("=")[1]!, "base64url").toString()).verifier as string;
  const done = await app.request(`/auth/callback?code=${CODE}&state=${encodeURIComponent(state)}`, from(address, { cookie: oauth }));
  const token = done.headers.getSetCookie().find((c) => c.startsWith("__Host-rc_session="))!.split(";")[0]!.split("=")[1]!;
  return { token, cookie: `__Host-rc_session=${token}`, oauth, state, verifier };
}

describe("the origin guard", () => {
  it("lets a same-origin sign-out through", async () => {
    const app = site();
    const { token, cookie } = await signIn(app);
    const res = await app.request("/auth/signout", { method: "POST", headers: { cookie, ...sameOrigin } });
    expect(res.status).toBe(303);
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(token) } })).toBeNull();
  });

  it("lets a sign-out with only Sec-Fetch-Site: same-origin through", async () => {
    const app = site();
    const { cookie } = await signIn(app);
    const res = await app.request("/auth/signout", { method: "POST", headers: { cookie, "sec-fetch-site": "same-origin" } });
    expect(res.status).toBe(303);
  });

  it.each([
    ["another site", crossSite],
    ["the null origin", { origin: "null" }],
    ["no origin, cross-site", { "sec-fetch-site": "cross-site" }],
    ["no origin and no Sec-Fetch-Site", {}],
  ])("refuses a sign-out from %s and keeps the session", async (_what, headers) => {
    const app = site();
    const { token, cookie } = await signIn(app);
    const res = await app.request("/auth/signout", { method: "POST", headers: { cookie, ...headers } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "cross_site" });
    expect(res.headers.getSetCookie().join()).not.toContain("rc_session=");
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(token) } })).not.toBeNull();
  });

  it.each(["/api/test-change", "/test-change", "/api/nothing-here", "/guilds/setup"])(
    "refuses a cross-site POST to %s, with the security headers and no-store",
    async (path) => {
      const res = await site().request(path, { method: "POST", headers: crossSite });
      expect(res.status).toBe(403);
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(name), name).toBe(value);
      expect(res.headers.get("cache-control")).toBe("no-store");
    },
  );

  it("lets a same-origin POST to a route through", async () => {
    const res = await site().request("/api/test-change", { method: "POST", headers: sameOrigin });
    expect(await res.json()).toEqual({ changed: true });
  });

  it("never stops a cross-site GET", async () => {
    const res = await site().request("/api/session", { headers: crossSite });
    expect(res.status).toBe(200);
  });

  it("checks against SITE_URL's origin, not the address the request reached", async () => {
    const res = await site().request("http://10.0.0.5:8080/api/test-change", { method: "POST", headers: { origin: "http://10.0.0.5:8080" } });
    expect(res.status).toBe(403);
  });
});

describe("the order of checks", () => {
  it("refuses a cross-site POST before reading its body", async () => {
    const res = await site().request("/api/test-change", { method: "POST", headers: crossSite, body: "x".repeat(64 * 1024 + 1) });
    expect(res.status).toBe(403);
  });

  it("applies the body limit to a same-origin POST", async () => {
    const res = await site().request("/api/test-change", { method: "POST", headers: sameOrigin, body: "x".repeat(64 * 1024 + 1) });
    expect(res.status).toBe(413);
  });

  it("never counts a cross-site POST toward the API limit", async () => {
    const app = site();
    for (let i = 0; i < API_LIMIT.limit + 5; i++) {
      await app.request("/api/test-change", { method: "POST", ...from("203.0.113.60", crossSite) });
    }
    expect((await app.request("/api/session", from("203.0.113.60"))).status).toBe(200);
  });

  it("counts an oversized same-origin POST toward the API limit", async () => {
    const app = site();
    for (let i = 0; i < API_LIMIT.limit; i++) {
      const res = await app.request("/api/test-change", { method: "POST", ...from("203.0.113.61", sameOrigin), body: "x".repeat(64 * 1024 + 1) });
      expect(res.status).toBe(413);
    }
    expect((await app.request("/api/session", from("203.0.113.61"))).status).toBe(429);
  });
});

describe("the API's rate limit", () => {
  it("allows 300 requests, then answers 429 with Retry-After until the window ends", async () => {
    const app = site();
    for (let i = 0; i < API_LIMIT.limit; i++) {
      expect((await app.request("/api/session", from("203.0.113.70"))).status, `request ${i + 1}`).toBe(200);
    }
    clock = new Date(T0.getTime() + 1500);
    const res = await app.request("/api/session", from("203.0.113.70"));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
    expect(res.headers.get("retry-after")).toBe(String(Math.ceil((API_LIMIT.windowMs - 1500) / 1000)));
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(name), name).toBe(value);
    expect(res.headers.get("cache-control")).toBe("no-store");

    clock = new Date(T0.getTime() + API_LIMIT.windowMs - 1);
    expect((await app.request("/api/session", from("203.0.113.70"))).status).toBe(429);
    clock = new Date(T0.getTime() + API_LIMIT.windowMs);
    expect((await app.request("/api/session", from("203.0.113.70"))).status).toBe(200);
  });

  it("counts every /api path, unknown ones included", async () => {
    const app = site();
    for (let i = 0; i < API_LIMIT.limit; i++) await app.request("/api/nothing-here", from("203.0.113.71"));
    expect((await app.request("/api/session", from("203.0.113.71"))).status).toBe(429);
  });

  it("keeps each address's count apart", async () => {
    const app = site();
    for (let i = 0; i < API_LIMIT.limit; i++) await app.request("/api/session", from("203.0.113.72"));
    expect((await app.request("/api/session", from("203.0.113.73"))).status).toBe(200);
  });

  it("doesn't limit the pages or the health check", async () => {
    const app = site();
    for (let i = 0; i < API_LIMIT.limit; i++) await app.request("/api/session", from("203.0.113.74"));
    expect((await app.request("/health", from("203.0.113.74"))).status).toBe(200);
  });

  it("shares one limit across an IPv6 /64, but not the next /64", async () => {
    const app = site();
    for (let i = 0; i < API_LIMIT.limit; i++) {
      await app.request("/api/session", from(`2001:db8:1:2::${(i + 1).toString(16)}`));
    }
    expect((await app.request("/api/session", from("2001:db8:1:2:abcd:ef01:2345:6789"))).status).toBe(429);
    expect((await app.request("/api/session", from("2001:db8:1:3::1"))).status).toBe(200);
  });

  it("uses the site's clock when there's no sign-in", async () => {
    const app = createSite({ now: () => clock, logError: () => {} });
    for (let i = 0; i < API_LIMIT.limit; i++) await app.request("/api/session", from("203.0.113.75"));
    expect((await app.request("/api/session", from("203.0.113.75"))).status).toBe(429);
    clock = new Date(T0.getTime() + API_LIMIT.windowMs);
    expect((await app.request("/api/session", from("203.0.113.75"))).status).toBe(200);
  });
});

describe("sign-in's limit", () => {
  it("is shared across an IPv6 /64 too", async () => {
    const app = site();
    for (let i = 0; i < SIGN_IN_LIMIT.limit; i++) await app.request("/auth/signin", from(`2001:db8:9:9::${i + 1}`));
    const res = await app.request("/auth/signin", from("2001:db8:9:9:ffff::1"));
    expect(res.headers.get("location")).toMatch(/reason=rate_limited/);
  });
});

describe("logs", () => {
  it("never carry a code, state, verifier, token, cookie, secret or query string", async () => {
    const logged: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(...args);
      });
    }
    const app = createSite({
      siteOrigin: SITE,
      auth: { config: CONFIG, discord, now: () => clock },
      routes: (a) => {
        a.get("/api/boom", () => {
          throw new Error("kaboom");
        });
      },
    });
    const { token, cookie, oauth, state, verifier } = await signIn(app);
    await app.request("/api/session?secret-query=2", from("203.0.113.80", { cookie }));
    await app.request("/auth/signout?secret-query=3", { method: "POST", headers: { cookie, ...crossSite } });
    await app.request("/api/test-change?secret-query=4", { method: "POST", headers: sameOrigin, body: "x".repeat(64 * 1024 + 1) });
    await app.request("/api/nothing?secret-query=5", from("203.0.113.80", { cookie }));
    await app.request("/api/boom?secret-query=6", from("203.0.113.80", { cookie }));
    for (let i = 0; i <= API_LIMIT.limit; i++) await app.request("/api/session?secret-query=7", from("203.0.113.81", { cookie }));

    const text = logged
      .map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === "string" ? x : JSON.stringify(x)))
      .join("\n");
    expect(text).toContain("kaboom"); // the 500 was logged, so the check below means something
    for (const secret of [CODE, state, verifier, ACCESS, token, sha256(token), oauth.split("=")[1]!, CONFIG.clientSecret, "secret-query"]) {
      expect(text, "a log line").not.toContain(secret);
    }
  });
});

describe("startSite", () => {
  it("guards against SITE_URL's origin", async () => {
    const { startSite } = await import("../../src/start.js");
    vi.stubEnv("SITE_URL", SITE);
    const running = await startSite({ port: 0, hostname: "127.0.0.1", logError: () => {} });
    try {
      const base = `http://127.0.0.1:${running!.port}`;
      const direct = await fetch(`${base}/api/test`, { method: "POST", headers: { origin: base } });
      expect(direct.status).toBe(403);
      const fromSite = await fetch(`${base}/api/test`, { method: "POST", headers: { origin: SITE } });
      expect(fromSite.status).not.toBe(403);
    } finally {
      await running?.close();
      vi.unstubAllEnvs();
    }
  });
});
