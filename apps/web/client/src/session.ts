export type SessionState =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "signedIn"; person: { id: string; displayName: string } };

/** Who's signed in, from the site's API (the cookie itself is never readable by scripts). */
export async function fetchSession(): Promise<SessionState> {
  const res = await fetch("/api/session", { credentials: "same-origin", headers: { Accept: "application/json" } });
  if (!res.ok) return { status: "signedOut" };
  const body = (await res.json()) as { signedIn: boolean; person?: { id: string; displayName: string } };
  return body.signedIn && body.person ? { status: "signedIn", person: body.person } : { status: "signedOut" };
}

/** The sign-in link that brings someone back to `next` (a path on this site). */
export function signInHref(next: string): string {
  return `/auth/signin?${new URLSearchParams({ next })}`;
}
