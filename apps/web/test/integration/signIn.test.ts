import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { features } from "@ready-check/core/features.js";
import { createSite } from "../../src/app.js";
import type { DiscordOAuth } from "../../src/auth/oauth.js";
import { makePerson, resetForever } from "../../../../test/forever.js";

// D2: the sign-in routes end to end, with a fake Discord and a fixed clock.
// Every cookie attribute, every failure reason, sliding and hard expiry,
// sign-out, and nothing secret in a log.

const DAY = 24 * 3600 * 1000;
const T0 = new Date("2027-01-04T18:00:00Z");
const CONFIG = {
  clientId: "111111111111111111",
  clientSecret: "client-secret-value",
  redirectUri: "https://ready-check-staging.up.railway.app/auth/callback",
};
const ANA = { id: "123456789012345678", username: "ana", globalName: "Ana" };
const CODE = "discord-code-value";
const ACCESS = "discord-access-token-value";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

type Cookie = { name: string; value: string; attrs: Record<string, string | true> };
function setCookies(res: Response): Cookie[] {
  return res.headers.getSetCookie().map((line) => {
    const [pair, ...rest] = line.split(";").map((p) => p.trim());
    const eq = pair.indexOf("=");
    const attrs: Record<string, string | true> = {};
    for (const a of rest) {
      const i = a.indexOf("=");
      if (i < 0) attrs[a.toLowerCase()] = true;
      else attrs[a.slice(0, i).toLowerCase()] = a.slice(i + 1);
    }
    return { name: pair.slice(0, eq), value: pair.slice(eq + 1), attrs };
  });
}
const cookieNamed = (res: Response, name: string) => setCookies(res).find((c) => c.name === name);

function expectHostCookie(cookie: Cookie | undefined, maxAge: number) {
  expect(cookie, "cookie set").toBeDefined();
  expect(cookie!.attrs.httponly).toBe(true);
  expect(cookie!.attrs.secure).toBe(true);
  expect(String(cookie!.attrs.samesite).toLowerCase()).toBe("lax");
  expect(cookie!.attrs.path).toBe("/");
  expect(cookie!.attrs.domain).toBeUndefined();
  expect(Number(cookie!.attrs["max-age"])).toBe(maxAge);
}

function expectCleared(res: Response, name: string) {
  const cookie = cookieNamed(res, name);
  expect(cookie, `${name} cleared`).toBeDefined();
  expect(Number(cookie!.attrs["max-age"])).toBe(0);
  expect(cookie!.attrs.secure).toBe(true);
  expect(cookie!.attrs.path).toBe("/");
}

function fakeDiscord(user: { id: string; username: string; globalName: string | null } = ANA) {
  return {
    exchangeCode: vi.fn<DiscordOAuth["exchangeCode"]>(async () => ({ accessToken: ACCESS })),
    fetchUser: vi.fn<DiscordOAuth["fetchUser"]>(async () => user),
    revoke: vi.fn<DiscordOAuth["revoke"]>(async () => {}),
  };
}

let clock: Date;
let discord: ReturnType<typeof fakeDiscord>;
let logged: unknown[][];
let site: ReturnType<typeof createSite>;

function build(user?: Parameters<typeof fakeDiscord>[0]) {
  discord = fakeDiscord(user);
  site = createSite({
    auth: { config: CONFIG, discord, now: () => clock },
    logError: (...args) => {
      logged.push(args);
    },
  });
}

beforeEach(async () => {
  await resetForever();
  clock = T0;
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
  }
  build();
  return () => vi.restoreAllMocks();
});

const get = (path: string, cookie?: string) => site.request(path, { headers: cookie ? { cookie } : {} });
const post = (path: string, cookie?: string, body?: string) =>
  site.request(path, {
    method: "POST",
    // From the site's own page, as D3's origin guard requires.
    headers: { origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body,
  });

/** Starts a sign-in; returns the oauth cookie as a Cookie header and the state Discord would echo. */
async function start(next = "/guilds/setup") {
  const res = await get(`/auth/signin?next=${encodeURIComponent(next)}`);
  const oauth = cookieNamed(res, "__Host-rc_oauth");
  const location = new URL(res.headers.get("location") ?? "about:blank");
  return { res, oauth, cookie: oauth ? `__Host-rc_oauth=${oauth.value}` : "", state: location.searchParams.get("state") ?? "", location };
}

/** A whole sign-in; returns the callback's response. */
async function signIn(next = "/guilds/setup", extraCookie?: string) {
  const s = await start(next);
  const cookie = [s.cookie, extraCookie].filter(Boolean).join("; ");
  return get(`/auth/callback?code=${CODE}&state=${encodeURIComponent(s.state)}`, cookie);
}

async function sessionCookieFrom(res: Response) {
  const token = cookieNamed(res, "__Host-rc_session")?.value;
  expect(token, "session cookie").toBeTruthy();
  return { token: token!, cookie: `__Host-rc_session=${token}` };
}

describe("GET /auth/signin", () => {
  it("sends you to Discord with state and PKCE, keeping them in a short-lived cookie", async () => {
    const { res, oauth, location } = await start("/guilds/setup");
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(location.searchParams.get("scope")).toBe("identify");
    expect(location.searchParams.get("redirect_uri")).toBe(CONFIG.redirectUri);
    expect(location.searchParams.get("client_id")).toBe(CONFIG.clientId);
    expectHostCookie(oauth, 600);

    const saved = JSON.parse(Buffer.from(oauth!.value, "base64url").toString());
    expect(saved.state).toBe(location.searchParams.get("state"));
    expect(saved.next).toBe("/guilds/setup");
    expect(location.searchParams.get("code_challenge")).toBe(createHash("sha256").update(saved.verifier).digest("base64url"));
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("makes a new state each time", async () => {
    expect((await start()).state).not.toBe((await start()).state);
  });

  it.each(["//evil.com", "https://evil.com", "/\\evil.com", "/auth/signin"])("keeps only a safe next (%s becomes /)", async (next) => {
    const { oauth } = await start(next);
    expect(JSON.parse(Buffer.from(oauth!.value, "base64url").toString()).next).toBe("/");
  });
});

describe("GET /auth/callback, signing in", () => {
  it("signs you in and lands you on the page you came from", async () => {
    const res = await signIn("/guilds/setup?tab=roles");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/guilds/setup?tab=roles");

    expect(discord.exchangeCode).toHaveBeenCalledWith(expect.objectContaining({ code: CODE, redirectUri: CONFIG.redirectUri }));
    const { verifier } = discord.exchangeCode.mock.calls[0][0];
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(discord.fetchUser).toHaveBeenCalledWith(ACCESS);
    expect(discord.revoke).toHaveBeenCalledWith(ACCESS);

    const session = cookieNamed(res, "__Host-rc_session");
    expectHostCookie(session, 90 * 24 * 3600);
    expectCleared(res, "__Host-rc_oauth");

    const person = await prisma.person.findUniqueOrThrow({ where: { discordId: ANA.id } });
    expect(person.displayName).toBe("Ana");
    const row = await prisma.session.findUniqueOrThrow({ where: { tokenHash: sha256(session!.value) } });
    expect(row.personId).toBe(person.id);
    expect(row.createdAt).toEqual(T0);
    expect(row.expiresAt).toEqual(new Date(T0.getTime() + 30 * DAY));
  });

  it("revokes Discord's token only after reading the user", async () => {
    await signIn();
    expect(discord.revoke.mock.invocationCallOrder[0]).toBeGreaterThan(discord.fetchUser.mock.invocationCallOrder[0]);
  });

  it("still signs you in when revoking fails", async () => {
    discord.revoke.mockRejectedValueOnce(new Error("Discord is down"));
    const res = await signIn();
    expect(res.headers.get("location")).toBe("/guilds/setup");
    expect(cookieNamed(res, "__Host-rc_session")?.value).toBeTruthy();
  });

  it("re-checks next on the way out, even if the cookie was tampered with", async () => {
    const s = await start("/guilds/setup");
    const saved = JSON.parse(Buffer.from(s.oauth!.value, "base64url").toString());
    const forged = Buffer.from(JSON.stringify({ ...saved, next: "//evil.com" })).toString("base64url");
    const res = await get(`/auth/callback?code=${CODE}&state=${encodeURIComponent(s.state)}`, `__Host-rc_oauth=${forged}`);
    expect(res.headers.get("location")).toBe("/");
  });

  it("makes a new session every sign-in and ends the one you came with", async () => {
    const first = await sessionCookieFrom(await signIn());
    const second = await sessionCookieFrom(await signIn("/", first.cookie));
    expect(second.token).not.toBe(first.token);
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(first.token) } })).toBeNull();
    expect(await prisma.session.count()).toBe(1);
  });

  it("leaves someone else's session alone when signing in", async () => {
    const other = await makePerson({ discordId: "223456789012345678" });
    const theirs = await createSession(other.id, T0);
    await signIn();
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(theirs.token) } })).not.toBeNull();
  });

  it("updates your display name when you sign in again", async () => {
    await signIn();
    build({ ...ANA, globalName: "Ana the Bold" });
    await signIn();
    expect((await prisma.person.findUniqueOrThrow({ where: { discordId: ANA.id } })).displayName).toBe("Ana the Bold");
  });
});

describe("GET /auth/callback, failing", () => {
  async function expectFailure(res: Response, reason: string, next = "/guilds/setup") {
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!, "https://site");
    expect(location.pathname).toBe("/signin-failed");
    expect(location.searchParams.get("reason")).toBe(reason);
    expect(location.searchParams.get("next")).toBe(next);
    expectCleared(res, "__Host-rc_oauth");
    expect(cookieNamed(res, "__Host-rc_session")?.value || "").toBe("");
    expect(await prisma.session.count()).toBe(0);
  }

  it("cancelled: you said no on Discord", async () => {
    const s = await start();
    const res = await get(`/auth/callback?error=access_denied&state=${encodeURIComponent(s.state)}`, s.cookie);
    await expectFailure(res, "cancelled");
    expect(discord.exchangeCode).not.toHaveBeenCalled();
  });

  it("expired: no sign-in cookie came back", async () => {
    await start();
    await expectFailure(await get(`/auth/callback?code=${CODE}&state=whatever`), "expired", "/");
    expect(discord.exchangeCode).not.toHaveBeenCalled();
  });

  it("expired: more than 10 minutes passed", async () => {
    const s = await start();
    clock = new Date(T0.getTime() + 10 * 60 * 1000 + 1000);
    await expectFailure(await get(`/auth/callback?code=${CODE}&state=${encodeURIComponent(s.state)}`, s.cookie), "expired");
    expect(discord.exchangeCode).not.toHaveBeenCalled();
  });

  it("works just inside the 10 minutes", async () => {
    const s = await start();
    clock = new Date(T0.getTime() + 9 * 60 * 1000);
    const res = await get(`/auth/callback?code=${CODE}&state=${encodeURIComponent(s.state)}`, s.cookie);
    expect(res.headers.get("location")).toBe("/guilds/setup");
  });

  it("expired: an unreadable sign-in cookie", async () => {
    await expectFailure(await get(`/auth/callback?code=${CODE}&state=x`, "__Host-rc_oauth=not-json!"), "expired", "/");
  });

  it.each([
    ["a different state", (state: string) => state.slice(0, -1) + (state.endsWith("A") ? "B" : "A")],
    ["no state", () => ""],
    ["another sign-in's state", () => "Z".repeat(43)],
  ])("mismatch: %s", async (_what, change) => {
    const s = await start();
    const res = await get(`/auth/callback?code=${CODE}&state=${encodeURIComponent(change(s.state))}`, s.cookie);
    await expectFailure(res, "mismatch");
    expect(discord.exchangeCode).not.toHaveBeenCalled();
  });

  it("discord_error: the code exchange fails", async () => {
    discord.exchangeCode.mockRejectedValueOnce(new Error("invalid_grant"));
    await expectFailure(await signIn(), "discord_error");
  });

  it("discord_error: reading the user fails", async () => {
    discord.fetchUser.mockRejectedValueOnce(new Error("401"));
    await expectFailure(await signIn(), "discord_error");
  });

  it("discord_error: Discord sent another error", async () => {
    const s = await start();
    await expectFailure(await get(`/auth/callback?error=server_error&state=${encodeURIComponent(s.state)}`, s.cookie), "discord_error");
  });

  it("refused: an id that isn't a Discord id", async () => {
    build({ id: "ghost:0b7f6c1e-3a52-4d5e-9a61-0f2d9c4b8e11", username: "boo", globalName: null });
    await expectFailure(await signIn(), "refused");
    expect(await prisma.person.count()).toBe(0);
  });

  it("refused: a person who asked to be forgotten", async () => {
    await makePerson({ discordId: ANA.id, forgottenAt: T0 });
    await expectFailure(await signIn(), "refused");
  });

  it("re-checks next on a failure too, even if the cookie was tampered with", async () => {
    const s = await start("/guilds/setup");
    const saved = JSON.parse(Buffer.from(s.oauth!.value, "base64url").toString());
    const forged = Buffer.from(JSON.stringify({ ...saved, next: "//evil.com" })).toString("base64url");
    const res = await get(`/auth/callback?error=access_denied&state=${encodeURIComponent(s.state)}`, `__Host-rc_oauth=${forged}`);
    expect(new URL(res.headers.get("location")!, "https://site").searchParams.get("next")).toBe("/");
  });

  // Sign-in leaves a forgotten person's row alone, whatever forget me later
  // does to its discordId.
  it("refused: writes nothing to a forgotten person's row", async () => {
    await makePerson({ discordId: ANA.id, displayName: "Forgotten", forgottenAt: T0 });
    await signIn();
    expect((await prisma.person.findUniqueOrThrow({ where: { discordId: ANA.id } })).displayName).toBe("Forgotten");
  });

  it("a failed sign-in keeps the session you came with", async () => {
    const before = await sessionCookieFrom(await signIn());
    discord.exchangeCode.mockRejectedValueOnce(new Error("invalid_grant"));
    const s = await start();
    await get(`/auth/callback?code=${CODE}&state=${encodeURIComponent(s.state)}`, `${s.cookie}; ${before.cookie}`);
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(before.token) } })).not.toBeNull();
  });
});

describe("GET /api/session", () => {
  it("says you're signed out without a cookie", async () => {
    const res = await get("/api/session");
    expect(await res.json()).toEqual({ signedIn: false, features: features() });
  });

  it("says who you are, and never the token", async () => {
    const { token, cookie } = await sessionCookieFrom(await signIn());
    const res = await get("/api/session", cookie);
    const text = await res.text();
    const person = await prisma.person.findUniqueOrThrow({ where: { discordId: ANA.id } });
    expect(JSON.parse(text)).toMatchObject({ signedIn: true, person: { id: person.id, displayName: "Ana" } });
    expect(text).not.toContain(token);
    expect(text).not.toContain(sha256(token));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it.each(["__Host-rc_session=" + "A".repeat(43), "__Host-rc_session=garbage"])("clears a cookie for no session (%s)", async (cookie) => {
    const res = await get("/api/session", cookie);
    expect(await res.json()).toEqual({ signedIn: false, ended: true, features: features() });
    expectCleared(res, "__Host-rc_session");
  });

  it("slides: still signed in 29 days after last use, then 29 more", async () => {
    const { cookie } = await sessionCookieFrom(await signIn());
    clock = new Date(T0.getTime() + 29 * DAY);
    expect(((await (await get("/api/session", cookie)).json()) as { signedIn: boolean }).signedIn).toBe(true);
    clock = new Date(T0.getTime() + 58 * DAY);
    expect(((await (await get("/api/session", cookie)).json()) as { signedIn: boolean }).signedIn).toBe(true);
  });

  it("ends after 30 days unused, clearing the cookie and the row", async () => {
    const { token, cookie } = await sessionCookieFrom(await signIn());
    clock = new Date(T0.getTime() + 30 * DAY);
    const res = await get("/api/session", cookie);
    expect(await res.json()).toEqual({ signedIn: false, ended: true, features: features() });
    expectCleared(res, "__Host-rc_session");
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(token) } })).toBeNull();
  });

  it("ends 90 days after sign-in however often you come back", async () => {
    const { cookie } = await sessionCookieFrom(await signIn());
    for (const day of [20, 40, 60, 80, 89]) {
      clock = new Date(T0.getTime() + day * DAY);
      expect(((await (await get("/api/session", cookie)).json()) as { signedIn: boolean }).signedIn, `day ${day}`).toBe(true);
    }
    clock = new Date(T0.getTime() + 90 * DAY);
    expect(((await (await get("/api/session", cookie)).json()) as { signedIn: boolean }).signedIn).toBe(false);
  });
});

describe("POST /auth/signout", () => {
  it("ends the session, clears the cookie and goes home", async () => {
    const { token, cookie } = await sessionCookieFrom(await signIn());
    const res = await post("/auth/signout", cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expectCleared(res, "__Host-rc_session");
    expect(cookieNamed(res, "__Host-rc_session")!.attrs.httponly).toBe(true);
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(token) } })).toBeNull();
    expect(await (await get("/api/session", cookie)).json()).toEqual({ signedIn: false, ended: true, features: features() });
  });

  it("goes home without a session too", async () => {
    const res = await post("/auth/signout");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
  });

  it("isn't a GET, so a link or image can't sign you out", async () => {
    const { token, cookie } = await sessionCookieFrom(await signIn());
    const res = await get("/auth/signout", cookie);
    expect(res.status).not.toBe(303);
    expect(await prisma.session.findUnique({ where: { tokenHash: sha256(token) } })).not.toBeNull();
  });
});

describe("request size", () => {
  it.each(["/auth/signout", "/api/session"])("refuses a body over 64 KB on %s", async (path) => {
    const res = await post(path, undefined, "x".repeat(64 * 1024 + 1));
    expect(res.status).toBe(413);
  });

  it("accepts a small body", async () => {
    expect((await post("/auth/signout", undefined, "x".repeat(1024))).status).toBe(303);
  });
});

describe("without sign-in configured", () => {
  it.each(["/auth/signin?next=/x", "/auth/callback?code=x&state=y"])("%s says sign-in is unavailable", async (path) => {
    const res = await createSite({ logError: () => {} }).request(path);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!, "https://site");
    expect(location.pathname).toBe("/signin-failed");
    expect(location.searchParams.get("reason")).toBe("unavailable");
    expect(location.searchParams.get("next") ?? "/").toMatch(/^\/(?!\/)/);
  });

  it("still answers /api/session", async () => {
    const res = await createSite({ logError: () => {} }).request("/api/session");
    expect(await res.json()).toEqual({ signedIn: false, features: features() });
  });
});

describe("logs", () => {
  it("never carry a code, state, verifier, token, cookie or query string", async () => {
    const s = await start("/guilds/setup?private=1");
    const saved = JSON.parse(Buffer.from(s.oauth!.value, "base64url").toString());
    discord.revoke.mockRejectedValueOnce(new Error("revoke failed"));
    const ok = await get(`/auth/callback?code=${CODE}&state=${encodeURIComponent(s.state)}`, s.cookie);
    const { token } = await sessionCookieFrom(ok);
    discord.exchangeCode.mockRejectedValueOnce(new Error("invalid_grant"));
    const failed = await start();
    await get(`/auth/callback?code=${CODE}-2&state=${encodeURIComponent(failed.state)}`, failed.cookie);
    await get("/api/session", `__Host-rc_session=${token}`);
    await post("/auth/signout", `__Host-rc_session=${token}`);

    const text = logged
      .flat()
      .map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === "string" ? x : JSON.stringify(x)))
      .join("\n");
    for (const secret of [CODE, s.state, saved.verifier, s.oauth!.value, token, sha256(token), ACCESS, CONFIG.clientSecret, "private=1"]) {
      expect(text, "a log line").not.toContain(secret);
    }
  });
});
