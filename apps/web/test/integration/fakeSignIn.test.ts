import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { createSite } from "../../src/app.js";
import { fakeSignInRoutes } from "../../src/testing/fakeSignIn.js";
import { resetForever } from "../../../../test/forever.js";

// D2: the fake sign-in makes a person and a session exactly as the callback
// does, so Playwright exercises the real session code.

beforeEach(resetForever);
const site = () => createSite({ routes: fakeSignInRoutes, logError: () => {} });

describe("GET /auth/test-signin", () => {
  it("signs a person in with a real session and redirects", async () => {
    const res = await site().request("/auth/test-signin?discordId=123456789012345678&name=Ana&next=/guilds/setup");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/guilds/setup");
    const line = res.headers.getSetCookie().find((c) => c.startsWith("__Host-rc_session="))!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/Secure/i);
    expect(line).toMatch(/SameSite=Lax/i);
    expect(line).toMatch(/Path=\//);
    const token = line.split(";")[0].split("=")[1];
    const row = await prisma.session.findUniqueOrThrow({
      where: { tokenHash: createHash("sha256").update(token).digest("hex") },
      include: { person: true },
    });
    expect(row.person).toMatchObject({ discordId: "123456789012345678", displayName: "Ana" });

    const me = await site().request("/api/session", { headers: { cookie: `__Host-rc_session=${token}` } });
    expect(((await me.json()) as { signedIn: boolean }).signedIn).toBe(true);
  });

  it("keeps only a safe next", async () => {
    const res = await site().request("/auth/test-signin?discordId=123456789012345678&name=Ana&next=//evil.com");
    expect(res.headers.get("location")).toBe("/");
  });

  it("refuses an id that isn't a Discord id, like the real sign-in", async () => {
    const res = await site().request("/auth/test-signin?discordId=ghost:abc&name=Boo&next=/");
    expect(res.headers.getSetCookie().join()).not.toContain("rc_session=");
    expect(await prisma.person.count()).toBe(0);
  });
});
