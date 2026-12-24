/** The port Railway gives the service (PORT), or 3000 when run elsewhere. */
export function sitePort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT?.trim();
  if (!raw) return 3000;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT must be a port number, not "${raw}".`);
  return port;
}

/**
 * The site's public address in this environment (SITE_URL), such as
 * https://ready-check-staging.up.railway.app: sign-in's redirect and the bot's
 * links are built from it (D2, D5). Unset while an environment has no address.
 * Only an https origin is accepted, except http://localhost for tests.
 */
export function siteUrl(env: NodeJS.ProcessEnv = process.env): URL | undefined {
  const raw = env.SITE_URL?.trim();
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`SITE_URL must be the site's address, such as https://example.up.railway.app, not "${raw}".`);
  }
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !local) throw new Error("SITE_URL must start with https://.");
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("SITE_URL must be only the site's origin, such as https://example.up.railway.app, with no path.");
  }
  return url;
}

export type AuthConfig = { clientId: string; clientSecret: string; redirectUri: string };

/**
 * Sign-in's settings: the Discord app's client id and secret, and the
 * redirect built from SITE_URL. null while any is missing, which turns
 * sign-in off (its routes then say it's unavailable). The secret is never logged.
 */
export function authConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig | null {
  const clientId = env.DISCORD_CLIENT_ID?.trim();
  const clientSecret = env.DISCORD_CLIENT_SECRET?.trim();
  const url = siteUrl(env);
  if (!clientId || !clientSecret || !url) return null;
  return { clientId, clientSecret, redirectUri: `${url.origin}/auth/callback` };
}

/**
 * ALLOWED_SERVER_IDS (D4): the Discord servers whose owners, guild leaders
 * and officers may use the site, as comma- or space-separated server ids.
 * Unset or blank, nobody may. Anything that isn't a server id throws,
 * naming the variable but never its value; the site then starts with
 * nobody allowed.
 */
export function allowedServerIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const parts = (env.ALLOWED_SERVER_IDS ?? "").split(/[\s,]+/).filter(Boolean);
  if (parts.some((part) => !/^\d{17,20}$/.test(part))) {
    throw new Error("ALLOWED_SERVER_IDS must list Discord server ids (17 to 20 digits), separated by commas or spaces.");
  }
  return [...new Set(parts)];
}
