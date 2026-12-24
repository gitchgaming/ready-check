import { timingSafeEqual } from "node:crypto";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  createSession,
  deleteSession,
  findSession,
  InvalidDiscordId,
  personForDiscordUser,
  SESSION_MAX_MS,
  SessionRefused,
} from "@ready-check/core/sessions.js";
import type { AuthConfig } from "../config.js";
import { addressKey, clientAddress, createRateLimiter } from "../rateLimit.js";
import { authorizeUrl, createPkce, type DiscordOAuth, randomState, safeReturnPath } from "./oauth.js";

export const SESSION_COOKIE = "__Host-rc_session";
export const OAUTH_COOKIE = "__Host-rc_oauth";
/** How long a sign-in may take between leaving for Discord and coming back. */
export const OAUTH_WINDOW_MS = 10 * 60 * 1000;

export type SiteAuth = { config: AuthConfig; discord: DiscordOAuth; now?: () => Date };

export type SignInFailure =
  | "cancelled"
  | "expired"
  | "mismatch"
  | "discord_error"
  | "refused"
  | "rate_limited"
  | "server_error"
  | "unavailable";

/** Sign-in starts and callbacks per address: 20 in 10 minutes. */
export const SIGN_IN_LIMIT = { limit: 20, windowMs: 10 * 60 * 1000 };
/** Callbacks from everyone together, each of which calls Discord: 300 in 10 minutes. */
export const CALLBACK_TOTAL_LIMIT = { limit: 300, windowMs: 10 * 60 * 1000 };

const COOKIE_BASE = { httpOnly: true, secure: true, sameSite: "Lax", path: "/" } as const;

type OAuthState = { state: string; verifier: string; next: string; issuedAt: number };

/** The cookie's session token, if it has one. */
export function sessionToken(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE) || undefined;
}

/**
 * Signs a person in: a new session (and token) every time, replacing any
 * session the browser already had. The fake sign-in for tests uses this too.
 */
export async function startSession(c: Context, personId: string, now: Date): Promise<void> {
  const old = sessionToken(c);
  if (old) await deleteSession(old);
  const { token } = await createSession(personId, now);
  setCookie(c, SESSION_COOKIE, token, { ...COOKIE_BASE, maxAge: Math.floor(SESSION_MAX_MS / 1000) });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, COOKIE_BASE);
}

function failed(c: Context, reason: SignInFailure, next: string) {
  deleteCookie(c, OAUTH_COOKIE, COOKIE_BASE);
  const params = new URLSearchParams({ reason, next: safeReturnPath(next) });
  return c.redirect(`/signin-failed?${params}`, 302);
}

function readOAuthCookie(c: Context): OAuthState | null {
  const raw = getCookie(c, OAUTH_COOKIE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<OAuthState>;
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.verifier !== "string" ||
      typeof parsed.next !== "string" ||
      typeof parsed.issuedAt !== "number"
    ) {
      return null;
    }
    return parsed as OAuthState;
  } catch {
    return null;
  }
}

function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Sign-in, its callback, sign-out and the session the pages read (D2). */
export function authRoutes(app: Hono, auth: SiteAuth | undefined): void {
  const now = () => auth?.now?.() ?? new Date();
  const perAddress = createRateLimiter({ ...SIGN_IN_LIMIT, now: () => now().getTime() });
  const callbacks = createRateLimiter({ ...CALLBACK_TOTAL_LIMIT, now: () => now().getTime() });
  const overLimit = (c: Context) => !perAddress.hit(addressKey(clientAddress(c)));

  app.get("/auth/signin", (c) => {
    const next = safeReturnPath(c.req.query("next"));
    if (!auth) return failed(c, "unavailable", next);
    if (overLimit(c)) return failed(c, "rate_limited", next);
    const state = randomState();
    const { verifier, challenge } = createPkce();
    const cookie: OAuthState = { state, verifier, next, issuedAt: now().getTime() };
    setCookie(c, OAUTH_COOKIE, Buffer.from(JSON.stringify(cookie)).toString("base64url"), {
      ...COOKIE_BASE,
      maxAge: OAUTH_WINDOW_MS / 1000,
    });
    const url = authorizeUrl({ clientId: auth.config.clientId, redirectUri: auth.config.redirectUri, state, challenge });
    return c.redirect(url.toString(), 302);
  });

  app.get("/auth/callback", async (c) => {
    const saved = readOAuthCookie(c);
    const next = saved?.next ?? "/";
    if (!auth) return failed(c, "unavailable", next);
    if (overLimit(c) || !callbacks.hit("all")) return failed(c, "rate_limited", next);
    const error = c.req.query("error");
    if (error) return failed(c, error === "access_denied" ? "cancelled" : "discord_error", next);
    if (!saved || now().getTime() - saved.issuedAt > OAUTH_WINDOW_MS || now().getTime() < saved.issuedAt) {
      return failed(c, "expired", next);
    }
    const state = c.req.query("state");
    const code = c.req.query("code");
    if (!state || !sameState(state, saved.state)) return failed(c, "mismatch", next);
    if (!code) return failed(c, "discord_error", next);

    let user;
    try {
      const { accessToken } = await auth.discord.exchangeCode({
        code,
        verifier: saved.verifier,
        redirectUri: auth.config.redirectUri,
      });
      try {
        user = await auth.discord.fetchUser(accessToken);
      } finally {
        // Discord's token has done its job; a failed revoke only logs.
        await auth.discord.revoke(accessToken).catch((err: unknown) => {
          console.error("Revoking Discord's access token failed:", err instanceof Error ? err.message : err);
        });
      }
    } catch (err) {
      console.error("Discord sign-in failed:", err instanceof Error ? err.message : err);
      return failed(c, "discord_error", next);
    }

    try {
      const person = await personForDiscordUser(user);
      await startSession(c, person.id, now());
    } catch (err) {
      if (err instanceof SessionRefused || err instanceof InvalidDiscordId) return failed(c, "refused", next);
      // The database down, say: log it and land on the friendly page like any other failure.
      console.error("Finishing sign-in failed:", err instanceof Error ? err.message : err);
      return failed(c, "server_error", next);
    }
    deleteCookie(c, OAUTH_COOKIE, COOKIE_BASE);
    return c.redirect(safeReturnPath(next), 302);
  });

  app.post("/auth/signout", async (c) => {
    const token = sessionToken(c);
    if (token) await deleteSession(token);
    clearSessionCookie(c);
    return c.redirect("/", 303);
  });

  app.get("/api/session", async (c) => {
    const token = sessionToken(c);
    const found = token ? await findSession(token, now()) : null;
    if (!found) {
      if (token) clearSessionCookie(c);
      return c.json({ signedIn: false });
    }
    return c.json({ signedIn: true, person: found.person });
  });
}
