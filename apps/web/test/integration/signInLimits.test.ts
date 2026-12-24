import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { pruneExpiredSessions, SESSION_MAX_MS } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { CALLBACK_TOTAL_LIMIT, SIGN_IN_LIMIT } from "../../src/auth/routes.js";
import type { DiscordOAuth } from "../../src/auth/oauth.js";
import { createRateLimiter, clientAddress } from "../../src/rateLimit.js";
import { makePerson, resetForever } from "../../../../test/forever.js";

// The D2 review's additions: sign-in's rate limits, a friendly page when
// finishing sign-in breaks on our side, and the daily prune of old sessions.

const CONFIG = { clientId: "111111111111111111", clientSecret: "s", redirectUri: "https://x.example.com/auth/callback" };
const ANA = { id: "123456789012345678", username: "ana", globalName: "Ana" };
let clock: Date;

function site(discord: Partial<DiscordOAuth> = {}) {
  const full: DiscordOAuth = {
    exchangeCode: async () => ({ accessToken: "t" }),
    fetchUser: async () => ANA,
    revoke: async () => {},
    ...discord,
  };
  return createSite({ auth: { config: CONFIG, discord: full, now: () => clock }, logError: () => {} });
}

function from(address: string) {
  return { headers: { "x-forwarded-for": address } };
}

beforeEach(async () => {
  await resetForever();
  clock = new Date("2027-01-04T18:00:00Z");
});
afterEach(() => vi.restoreAllMocks());

describe("sign-in's rate limit", () => {
  it("stops an address after its limit, and lets it in again next window", async () => {
    const app = site();
    for (let i = 0; i < SIGN_IN_LIMIT.limit; i++) {
      const res = await app.request("/auth/signin", from("203.0.113.7"));
      expect(res.headers.get("location")).toMatch(/^https:\/\/discord\.com\//);
    }
    const blocked = await app.request("/auth/signin", from("203.0.113.7"));
    expect(blocked.headers.get("location")).toMatch(/^\/signin-failed\?reason=rate_limited/);
    // Another address is unaffected.
    const other = await app.request("/auth/signin", from("198.51.100.1"));
    expect(other.headers.get("location")).toMatch(/^https:\/\/discord\.com\//);
    clock = new Date(clock.getTime() + SIGN_IN_LIMIT.windowMs);
    const later = await app.request("/auth/signin", from("203.0.113.7"));
    expect(later.headers.get("location")).toMatch(/^https:\/\/discord\.com\//);
  });

  it("counts callbacks too, before calling Discord", async () => {
    const exchangeCode = vi.fn(async () => ({ accessToken: "t" }));
    const app = site({ exchangeCode });
    for (let i = 0; i < SIGN_IN_LIMIT.limit; i++) await app.request("/auth/callback?code=c&state=s", from("203.0.113.8"));
    const res = await app.request("/auth/callback?code=c&state=s", from("203.0.113.8"));
    expect(res.headers.get("location")).toMatch(/^\/signin-failed\?reason=rate_limited/);
  });

  it("can't be dodged by sending a made-up forwarded address first", async () => {
    const app = site();
    for (let i = 0; i <= SIGN_IN_LIMIT.limit; i++) {
      await app.request("/auth/signin", { headers: { "x-forwarded-for": `10.0.0.${i}, 203.0.113.9` } });
    }
    const res = await app.request("/auth/signin", { headers: { "x-forwarded-for": "10.9.9.9, 203.0.113.9" } });
    expect(res.headers.get("location")).toMatch(/reason=rate_limited/);
  });

  it("caps callbacks from everyone together", () => {
    expect(CALLBACK_TOTAL_LIMIT.limit).toBeGreaterThan(SIGN_IN_LIMIT.limit);
  });

  /** A real sign-in up to the callback, so only the limit can stop it before Discord. */
  async function validCallback(app: ReturnType<typeof site>, address: string) {
    const start = await app.request("/auth/signin?next=/", from(address));
    const cookie = start.headers.getSetCookie()[0]!.split(";")[0]!;
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    return app.request(`/auth/callback?code=c&state=${state}`, { headers: { cookie, "x-forwarded-for": address } });
  }

  it("refuses a valid callback over the limit without calling Discord", async () => {
    const exchangeCode = vi.fn(async () => ({ accessToken: "t" }));
    const app = site({ exchangeCode });
    for (let i = 0; i < SIGN_IN_LIMIT.limit - 1; i++) await app.request("/auth/signin", from("203.0.113.20"));
    // The sign-in start uses the last allowed hit; its callback is one over.
    const res = await validCallback(app, "203.0.113.20");
    expect(res.headers.get("location")).toMatch(/reason=rate_limited/);
    expect(exchangeCode).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie().join()).not.toContain("rc_session=");
  });

  it("stays blocked until the window has fully passed", async () => {
    const app = site();
    for (let i = 0; i <= SIGN_IN_LIMIT.limit; i++) await app.request("/auth/signin", from("203.0.113.21"));
    clock = new Date(clock.getTime() + SIGN_IN_LIMIT.windowMs - 1);
    expect((await app.request("/auth/signin", from("203.0.113.21"))).headers.get("location")).toMatch(/reason=rate_limited/);
  });

  it("stops callbacks from many addresses once the shared cap is reached", async () => {
    const exchangeCode = vi.fn(async () => ({ accessToken: "t" }));
    const app = site({ exchangeCode });
    for (let i = 0; i < CALLBACK_TOTAL_LIMIT.limit; i++) {
      await app.request("/auth/callback?code=c&state=s", from(`198.18.${i >> 8}.${i & 255}`));
    }
    const res = await validCallback(app, "203.0.113.22");
    expect(res.headers.get("location")).toMatch(/reason=rate_limited/);
    expect(exchangeCode).not.toHaveBeenCalled();
  });
});

describe("createRateLimiter and clientAddress", () => {
  it("counts per key in fixed windows", () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => t });
    expect([limiter.hit("a"), limiter.hit("a"), limiter.hit("a"), limiter.hit("b")]).toEqual([true, true, false, true]);
    t = 1000;
    expect(limiter.hit("a")).toBe(true);
  });

  it("reads the proxy's own entry, the last one", async () => {
    const app = createSite({ routes: (a) => a.get("/who", (c) => c.text(clientAddress(c))) });
    expect(await (await app.request("/who", from("1.1.1.1, 203.0.113.5"))).text()).toBe("203.0.113.5");
    expect(await (await app.request("/who")).text()).toBe("unknown");
  });
});

describe("finishing sign-in when our side breaks", () => {
  it("lands on the friendly page, logged, with the sign-in cookie cleared", async () => {
    const app = site();
    const start = await app.request("/auth/signin?next=/guilds", from("203.0.113.10"));
    const cookie = start.headers.getSetCookie()[0]!.split(";")[0]!;
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    vi.spyOn(prisma.person, "upsert").mockRejectedValueOnce(new Error("database is down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await app.request(`/auth/callback?code=c&state=${state}`, {
      headers: { cookie, "x-forwarded-for": "203.0.113.10" },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/signin-failed?reason=server_error&next=%2Fguilds");
    expect(res.headers.getSetCookie().some((c) => c.startsWith("__Host-rc_oauth=;") && /Max-Age=0/i.test(c))).toBe(true);
    expect(error).toHaveBeenCalledWith("Finishing sign-in failed:", "database is down");
  });
});

describe("pruneExpiredSessions", () => {
  it("deletes sessions past their expiry or 90 days, and keeps live ones", async () => {
    const person = await makePerson({ discordId: ANA.id });
    const now = new Date("2027-06-01T00:00:00Z");
    const mk = (createdAt: Date, expiresAt: Date, tokenHash: string) =>
      prisma.session.create({ data: { personId: person.id, tokenHash, createdAt, lastUsedAt: createdAt, expiresAt } });
    await mk(new Date(now.getTime() - 40 * 86400_000), new Date(now.getTime() - 1), "expired");
    await mk(new Date(now.getTime() - SESSION_MAX_MS), now, "too-old");
    const live = await mk(new Date(now.getTime() - 86400_000), new Date(now.getTime() + 86400_000), "live");
    expect(await pruneExpiredSessions(now)).toBe(2);
    expect((await prisma.session.findMany()).map((s) => s.id)).toEqual([live.id]);
  });
});
