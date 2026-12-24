import type { Context } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";

export const SESSION_COOKIE = "__Host-rc_session";
export const COOKIE_BASE = { httpOnly: true, secure: true, sameSite: "Lax", path: "/" } as const;

/** The cookie's session token, if it has one. */
export function sessionToken(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE) || undefined;
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, COOKIE_BASE);
}
