export type Person = { id: string; displayName: string };
export type ClosedReason = "not_open" | "starting" | "not_allowed";

export type SessionState =
  | { status: "loading" }
  | { status: "signedOut"; ended: boolean }
  | { status: "unreachable" }
  | { status: "busy"; retryAfter: number }
  | { status: "open"; person: Person }
  | { status: "closed"; person: Person; reason: ClosedReason; inAllowedServer: boolean };

/** Seconds from a 429's Retry-After, at least 1 and at most 5 minutes. */
export function retryAfterSeconds(res: Response): number {
  const n = Number(res.headers.get("Retry-After"));
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.ceil(n), 300) : 30;
}

async function getJson(path: string): Promise<Response | null> {
  try {
    return await fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" } });
  } catch {
    return null;
  }
}

/** Who's signed in and whether the site is open to them (the cookie itself is never readable by scripts). */
export async function fetchSession(): Promise<SessionState> {
  const res = await getJson("/api/session");
  if (!res) return { status: "unreachable" };
  if (res.status === 429) return { status: "busy", retryAfter: retryAfterSeconds(res) };
  if (!res.ok) return { status: "unreachable" };
  const body = (await res.json()) as {
    signedIn: boolean;
    ended?: boolean;
    person?: Person;
    access?: "open" | "closed";
    reason?: ClosedReason;
    inAllowedServer?: boolean;
  };
  if (!body.signedIn || !body.person) return { status: "signedOut", ended: body.ended === true };
  if (body.access === "open") return { status: "open", person: body.person };
  return {
    status: "closed",
    person: body.person,
    reason: body.reason ?? "not_open",
    inAllowedServer: body.inAllowedServer === true,
  };
}

export type HomeRole = { id: string; name: string | null };
export type HomeGuild = {
  id: string;
  name: string;
  serverName: string | null;
  leaderRoles: HomeRole[];
  officerRoles: HomeRole[];
};
export type HomeData = { guilds: HomeGuild[]; ownedServersWithoutGuild: { id: string; name: string | null }[] };

export type ApiResult<T> =
  | { status: "ok"; data: T }
  | { status: "signedOut" }
  | { status: "closed"; reason: ClosedReason }
  | { status: "busy"; retryAfter: number }
  | { status: "unreachable" };

/** A GET from the site's API, with its refusals spelled out for the pages. */
export async function fetchApi<T>(path: string): Promise<ApiResult<T>> {
  const res = await getJson(path);
  if (!res) return { status: "unreachable" };
  if (res.status === 401) return { status: "signedOut" };
  if (res.status === 403) {
    const body = (await res.json().catch(() => ({}))) as { reason?: ClosedReason };
    return { status: "closed", reason: body.reason ?? "not_allowed" };
  }
  if (res.status === 429) return { status: "busy", retryAfter: retryAfterSeconds(res) };
  if (!res.ok) return { status: "unreachable" };
  return { status: "ok", data: (await res.json()) as T };
}

/**
 * The sign-in link that brings someone back to `next`. Only a plain path on
 * this site is kept (the server checks again with safeReturnPath); anything
 * else becomes the front page.
 */
export function signInHref(next: string): string {
  const safe = /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/.test(next) ? next : "/";
  return `/auth/signin?${new URLSearchParams({ next: safe })}`;
}

/** The page someone is on, to come back to after signing in. */
export function currentPath(): string {
  return window.location.pathname + window.location.search;
}
