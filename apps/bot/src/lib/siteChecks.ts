import { authConfig } from "@ready-check/web/config.js";

/**
 * What to warn about at boot so a broken sign-in shows in the logs, not on a
 * phone (D2): sign-in off because something is missing, or a redirect the
 * Discord application doesn't list. Never mentions the client secret's value.
 */
export function signInWarnings(env: NodeJS.ProcessEnv, applicationRedirects: readonly string[] | null): string[] {
  let config;
  try {
    config = authConfig(env);
  } catch (err) {
    return [`Sign-in is off: ${err instanceof Error ? err.message : String(err)}`];
  }
  if (!config) {
    const missing = ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "SITE_URL"].filter((name) => !env[name]?.trim());
    return [`Sign-in is off until ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} set.`];
  }
  if (applicationRedirects && !applicationRedirects.includes(config.redirectUri)) {
    return [
      `Sign-in will fail: the Discord application's OAuth2 redirects don't include ${config.redirectUri}. Add it in the Developer Portal (OAuth2 → Redirects).`,
    ];
  }
  return [];
}
