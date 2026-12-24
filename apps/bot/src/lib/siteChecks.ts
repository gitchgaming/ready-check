import { allowedServerIds, authConfig } from "@ready-check/web/config.js";

/**
 * What to warn about at boot so a broken sign-in shows in the logs, not on a
 * phone (D2): sign-in off because something is missing, or a redirect the
 * Discord application doesn't list. Never mentions the client secret's value.
 */
/** Behind Railway's proxy, the origin guard (D3) has nothing to match without SITE_URL. */
export const NO_SITE_URL =
  "Without SITE_URL the site refuses every change, sign-out included: set it to the site's https address.";

export function signInWarnings(
  env: NodeJS.ProcessEnv,
  application: { id: string; redirectUris: readonly string[] } | null,
): string[] {
  let config;
  try {
    config = authConfig(env);
  } catch (err) {
    return [`Sign-in is off: ${err instanceof Error ? err.message : String(err)}`];
  }
  if (!config) {
    const missing = ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "SITE_URL"].filter((name) => !env[name]?.trim());
    const off = `Sign-in is off until ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} set.`;
    return missing.includes("SITE_URL") ? [off, NO_SITE_URL] : [off];
  }
  if (!application) {
    return [`Sign-in's redirect couldn't be checked against the Discord application; make sure it lists ${config.redirectUri}.`];
  }
  const warnings: string[] = [];
  if (application.id !== config.clientId) {
    warnings.push(
      "Sign-in will fail: DISCORD_CLIENT_ID isn't this bot's own Discord application. Use the client id of the app whose token this environment runs.",
    );
  }
  if (!application.redirectUris.includes(config.redirectUri)) {
    warnings.push(
      `Sign-in will fail: the Discord application's OAuth2 redirects don't include ${config.redirectUri}. Add it in the Developer Portal (OAuth2 → Redirects).`,
    );
  }
  return warnings;
}

/**
 * What to warn about at boot for the allowlist (D4): nobody can get in while
 * ALLOWED_SERVER_IDS is empty or malformed, and a listed server the bot
 * isn't in lets nobody in. `botServerIds` is the servers the bot is in, once
 * it knows them.
 */
export function siteAccessWarnings(env: NodeJS.ProcessEnv, botServerIds?: Iterable<string>): string[] {
  let listed: string[];
  try {
    listed = allowedServerIds(env);
  } catch (err) {
    return [`Nobody can get into the site: ${err instanceof Error ? err.message : String(err)}`];
  }
  if (listed.length === 0) return ["Nobody can get into the site until ALLOWED_SERVER_IDS is set."];
  return botServerIds ? missingServerWarnings(env, botServerIds) : [];
}

/** One warning for each listed server the bot isn't in (none when the list is empty or malformed). */
export function missingServerWarnings(env: NodeJS.ProcessEnv, botServerIds: Iterable<string>): string[] {
  let listed: string[];
  try {
    listed = allowedServerIds(env);
  } catch {
    return [];
  }
  const inServers = new Set(botServerIds);
  return listed.filter((id) => !inServers.has(id)).map((id) => `The bot isn't in server ${id} from ALLOWED_SERVER_IDS.`);
}
