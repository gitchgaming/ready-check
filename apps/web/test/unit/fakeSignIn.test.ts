import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createSite } from "../../src/app.js";

// D2: the fake sign-in for tests and Playwright must never reach a real
// build. The image-level checks (no apps/web/dist/testing, no "test-signin"
// string, a 404) are in CI's docker job.

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const TSCONFIG = fileURLToPath(new URL("../../tsconfig.json", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

describe("the fake sign-in", () => {
  // The contract says 404; without sign-in configured, /auth/* may instead
  // redirect to the sign-in-unavailable page. Either way: no session, no person.
  it.each([
    ["without sign-in configured", {}],
    [
      "with sign-in configured",
      {
        auth: {
          config: { clientId: "1", clientSecret: "s", redirectUri: "https://site/auth/callback" },
          discord: { exchangeCode: async () => ({ accessToken: "a" }), fetchUser: async () => ({ id: "123456789012345678", username: "a", globalName: null }), revoke: async () => {} },
        },
      },
    ],
  ])("isn't a route of the real site, %s", async (_what, options) => {
    const site = createSite({ logError: () => {}, ...options });
    const res = await site.request("/auth/test-signin?discordId=123456789012345678&name=Ana&next=/guilds");
    expect(res.headers.getSetCookie().join()).not.toContain("rc_session=");
    expect(res.headers.get("location")).not.toBe("/guilds");
    expect([404, 302]).toContain(res.status);
  });

  it("is never imported by the site's own code", () => {
    const offenders = files(SRC)
      .filter((f) => !relative(SRC, f).startsWith("testing"))
      .filter((f) => /from\s+["'][^"']*testing\/|import\(\s*["'][^"']*testing\//.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it("is left out of the build", () => {
    // tsconfig.json may hold comments, so look for the exclude by text.
    const text = readFileSync(TSCONFIG, "utf8");
    expect(text).toMatch(/"exclude"\s*:\s*\[[^\]]*"src\/testing\/\*\*"/);
  });
});
