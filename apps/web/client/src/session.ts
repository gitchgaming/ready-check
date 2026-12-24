export type SessionState =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "unreachable" }
  | { status: "signedIn"; person: { id: string; displayName: string } };

/** Who's signed in, from the site's API (the cookie itself is never readable by scripts). */
export async function fetchSession(): Promise<SessionState> {
  let res: Response;
  try {
    res = await fetch("/api/session", { credentials: "same-origin", headers: { Accept: "application/json" } });
  } catch {
    return { status: "unreachable" };
  }
  if (!res.ok) return { status: "unreachable" };
  const body = (await res.json()) as { signedIn: boolean; person?: { id: string; displayName: string } };
  return body.signedIn && body.person ? { status: "signedIn", person: body.person } : { status: "signedOut" };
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
