import { describe, expect, it } from "vitest";
import { authConfig } from "../../src/config.js";

// D2: sign-in is on only when the app's id, its secret and the site's
// address are all set; the redirect is built from the address.

const full = {
  DISCORD_CLIENT_ID: "111111111111111111",
  DISCORD_CLIENT_SECRET: "secret",
  SITE_URL: "https://ready-check-staging.up.railway.app",
};

describe("authConfig", () => {
  it("builds the one redirect address from SITE_URL", () => {
    expect(authConfig(full)).toEqual({
      clientId: "111111111111111111",
      clientSecret: "secret",
      redirectUri: "https://ready-check-staging.up.railway.app/auth/callback",
    });
  });

  it("doesn't double the slash when SITE_URL ends in one", () => {
    expect(authConfig({ ...full, SITE_URL: "https://ready-check-staging.up.railway.app/" })?.redirectUri).toBe(
      "https://ready-check-staging.up.railway.app/auth/callback",
    );
  });

  it.each(["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "SITE_URL"])("is off without %s", (name) => {
    expect(authConfig({ ...full, [name]: undefined })).toBeNull();
    expect(authConfig({ ...full, [name]: "" })).toBeNull();
  });
});
