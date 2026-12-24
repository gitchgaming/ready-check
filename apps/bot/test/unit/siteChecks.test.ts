import { describe, expect, it } from "vitest";
import { NO_SITE_URL, signInWarnings } from "../../src/lib/siteChecks.js";

const env = {
  DISCORD_CLIENT_ID: "123",
  DISCORD_CLIENT_SECRET: "shh-very-secret",
  SITE_URL: "https://ready-check-staging.up.railway.app",
};
const redirect = "https://ready-check-staging.up.railway.app/auth/callback";
// The Discord application as GET /applications/@me describes it.
const app = (redirectUris: string[], id = "123") => ({ id, redirectUris });

describe("signInWarnings", () => {
  it("is quiet when sign-in is set up and Discord lists its redirect", () => {
    expect(signInWarnings(env, app([redirect, "https://other.example.com/cb"]))).toEqual([]);
  });

  it("says the redirect is unchecked when Discord's application couldn't be read", () => {
    const [warning] = signInWarnings(env, null);
    expect(warning).toContain("couldn't be checked");
    expect(warning).toContain(redirect);
  });

  it("warns when DISCORD_CLIENT_ID isn't this bot's own application", () => {
    const warnings = signInWarnings(env, app([redirect], "999"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("DISCORD_CLIENT_ID");
  });

  it("warns when Discord doesn't list the redirect", () => {
    const [warning] = signInWarnings(env, app(["https://old.example.com/auth/callback"]));
    expect(warning).toContain(redirect);
    expect(warning).toContain("Redirects");
  });

  it("names what's missing when sign-in is off, never the secret", () => {
    expect(signInWarnings({ DISCORD_CLIENT_ID: "123" }, app([]))).toEqual([
      "Sign-in is off until DISCORD_CLIENT_SECRET, SITE_URL are set.",
      NO_SITE_URL,
    ]);
    expect(signInWarnings({ ...env, SITE_URL: "" }, app([]))).toEqual(["Sign-in is off until SITE_URL is set.", NO_SITE_URL]);
    for (const warning of [...signInWarnings(env, app([])), ...signInWarnings({ ...env, SITE_URL: "nope" }, app([]))]) {
      expect(warning).not.toContain("shh-very-secret");
    }
  });

  it("still says sign-in is off when Discord's list couldn't be read", () => {
    expect(signInWarnings({}, null)).toEqual(["Sign-in is off until DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, SITE_URL are set.", NO_SITE_URL]);
  });

  it("counts a variable of only spaces as missing", () => {
    expect(signInWarnings({ ...env, DISCORD_CLIENT_SECRET: "  " }, app([redirect]))).toEqual([
      "Sign-in is off until DISCORD_CLIENT_SECRET is set.",
    ]);
  });

  it("needs the redirect exactly: a trailing slash or another scheme doesn't count", () => {
    expect(signInWarnings(env, app([redirect + "/"]))).toHaveLength(1);
    expect(signInWarnings(env, app([redirect.replace("https:", "http:")]))).toHaveLength(1);
    expect(signInWarnings({ ...env, SITE_URL: env.SITE_URL + "/" }, app([redirect]))).toEqual([]);
  });

  it("never prints the secret, whatever goes wrong", () => {
    const cases = [signInWarnings(env, null), signInWarnings(env, app(["x"])), signInWarnings({ ...env, SITE_URL: "http://evil" }, app([]))];
    for (const warning of cases.flat()) expect(warning).not.toContain("shh-very-secret");
  });
});

describe("siteAccessWarnings", () => {
  it("warns that nobody can get in while ALLOWED_SERVER_IDS is unset or blank", async () => {
    const { siteAccessWarnings } = await import("../../src/lib/siteChecks.js");
    for (const env of [{}, { ALLOWED_SERVER_IDS: " " }]) {
      expect(siteAccessWarnings(env)).toContain("Nobody can get into the site until ALLOWED_SERVER_IDS is set.");
    }
  });

  it("is quiet about the list when it's set", async () => {
    const { siteAccessWarnings } = await import("../../src/lib/siteChecks.js");
    expect(siteAccessWarnings({ ALLOWED_SERVER_IDS: "111111111111111111" })).not.toContain(
      "Nobody can get into the site until ALLOWED_SERVER_IDS is set.",
    );
  });

  it("warns for each listed server the bot isn't in, once it knows its servers", async () => {
    const { siteAccessWarnings } = await import("../../src/lib/siteChecks.js");
    const env = { ALLOWED_SERVER_IDS: "111111111111111111,222222222222222222" };
    expect(siteAccessWarnings(env, ["111111111111111111"])).toEqual([
      "The bot isn't in server 222222222222222222 from ALLOWED_SERVER_IDS.",
    ]);
    expect(siteAccessWarnings(env, ["111111111111111111", "222222222222222222"])).toEqual([]);
  });

  it("says nobody can get in when the list is malformed, without its value", async () => {
    const { siteAccessWarnings } = await import("../../src/lib/siteChecks.js");
    const [warning] = siteAccessWarnings({ ALLOWED_SERVER_IDS: "Main Server" });
    expect(warning).toContain("Nobody can get into the site");
    expect(warning).not.toContain("Main Server");
  });
});
