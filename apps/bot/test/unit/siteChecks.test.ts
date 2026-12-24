import { describe, expect, it } from "vitest";
import { signInWarnings } from "../../src/lib/siteChecks.js";

const env = {
  DISCORD_CLIENT_ID: "123",
  DISCORD_CLIENT_SECRET: "shh-very-secret",
  SITE_URL: "https://ready-check-staging.up.railway.app",
};
const redirect = "https://ready-check-staging.up.railway.app/auth/callback";

describe("signInWarnings", () => {
  it("is quiet when sign-in is set up and Discord lists its redirect", () => {
    expect(signInWarnings(env, [redirect, "https://other.example.com/cb"])).toEqual([]);
  });

  it("is quiet when Discord's list couldn't be read", () => {
    expect(signInWarnings(env, null)).toEqual([]);
  });

  it("warns when Discord doesn't list the redirect", () => {
    const [warning] = signInWarnings(env, ["https://old.example.com/auth/callback"]);
    expect(warning).toContain(redirect);
    expect(warning).toContain("Redirects");
  });

  it("names what's missing when sign-in is off, never the secret", () => {
    expect(signInWarnings({ DISCORD_CLIENT_ID: "123" }, [])).toEqual([
      "Sign-in is off until DISCORD_CLIENT_SECRET, SITE_URL are set.",
    ]);
    expect(signInWarnings({ ...env, SITE_URL: "" }, [])).toEqual(["Sign-in is off until SITE_URL is set."]);
    for (const warning of [...signInWarnings(env, []), ...signInWarnings({ ...env, SITE_URL: "nope" }, [])]) {
      expect(warning).not.toContain("shh-very-secret");
    }
  });
});
