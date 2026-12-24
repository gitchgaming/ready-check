import { createHash, randomBytes } from "node:crypto";

// Discord sign-in (phase 0c, D2): the authorization code flow with PKCE, the
// identify scope only. Discord's tokens are used once to learn who signed in,
// then revoked; nothing of theirs is stored.

export const DISCORD_AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
export const DISCORD_API = "https://discord.com/api/v10";
const MAX_RETURN_PATH = 512;

/**
 * Where to send someone after sign-in: a path on this site, or "/". Refuses
 * anything a browser could read as another site (`//host`, `/\host`, a
 * scheme, encoded forms of those), control characters, and the sign-in
 * routes themselves.
 */
export function safeReturnPath(raw: string | undefined | null): string {
  if (!raw || raw.length > MAX_RETURN_PATH) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return "/";
  let decoded = raw;
  for (let i = 0; i < 3; i++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return "/";
    }
    if (next === decoded) break;
    decoded = next;
  }
  if (!decoded.startsWith("/") || decoded.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(decoded)) return "/";
  let url: URL;
  try {
    url = new URL(raw, "https://ready-check.invalid");
  } catch {
    return "/";
  }
  if (url.origin !== "https://ready-check.invalid") return "/";
  if (url.pathname === "/auth" || url.pathname.startsWith("/auth/")) return "/";
  return url.pathname + url.search + url.hash;
}

export function randomState(): string {
  return randomBytes(32).toString("base64url");
}

/** A PKCE verifier (64 base64url characters) and its S256 challenge. */
export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function authorizeUrl(options: { clientId: string; redirectUri: string; state: string; challenge: string }): URL {
  const url = new URL(DISCORD_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("scope", "identify");
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  // Someone who already allowed Ready Check skips Discord's consent screen.
  url.searchParams.set("prompt", "none");
  return url;
}

export type DiscordUser = { id: string; username: string; globalName: string | null };

/** What sign-in needs from Discord; tests pass a fake. */
export type DiscordOAuth = {
  exchangeCode(args: { code: string; verifier: string; redirectUri: string }): Promise<{ accessToken: string }>;
  fetchUser(accessToken: string): Promise<DiscordUser>;
  revoke(accessToken: string): Promise<void>;
};

/** Discord's real OAuth endpoints. Errors name the step and status, never a token. */
export function discordOAuth(options: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}): DiscordOAuth {
  const doFetch = options.fetch ?? fetch;
  const basic = `Basic ${Buffer.from(`${options.clientId}:${options.clientSecret}`).toString("base64")}`;
  const form = (body: Record<string, string>) => ({
    method: "POST",
    headers: { Authorization: basic, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return {
    async exchangeCode({ code, verifier, redirectUri }) {
      const res = await doFetch(
        `${DISCORD_API}/oauth2/token`,
        form({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }),
      );
      if (!res.ok) throw new Error(`Discord's token exchange answered ${res.status}.`);
      const body = (await res.json()) as { access_token?: unknown };
      if (typeof body.access_token !== "string") throw new Error("Discord's token exchange returned no access token.");
      return { accessToken: body.access_token };
    },
    async fetchUser(accessToken) {
      const res = await doFetch(`${DISCORD_API}/users/@me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Discord's user lookup answered ${res.status}.`);
      const body = (await res.json()) as { id?: unknown; username?: unknown; global_name?: unknown };
      if (typeof body.id !== "string" || typeof body.username !== "string") {
        throw new Error("Discord's user lookup returned no user.");
      }
      return { id: body.id, username: body.username, globalName: typeof body.global_name === "string" ? body.global_name : null };
    },
    async revoke(accessToken) {
      const res = await doFetch(
        `${DISCORD_API}/oauth2/token/revoke`,
        form({ token: accessToken, token_type_hint: "access_token" }),
      );
      if (!res.ok) throw new Error(`Discord's token revoke answered ${res.status}.`);
    },
  };
}
