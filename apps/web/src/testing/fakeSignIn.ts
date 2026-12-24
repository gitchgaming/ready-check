// TESTS AND PLAYWRIGHT ONLY. Never imported by the site's real entry points,
// and left out of `tsc -b` (apps/web/tsconfig.json excludes src/testing), so
// no build and no Docker image contains it. CI checks the image for it.
import type { Hono } from "hono";
import { personForDiscordUser } from "@ready-check/core/sessions.js";
import { safeReturnPath } from "../auth/oauth.js";
import { ROUTE_ACTIONS, guardedRoute } from "../access.js";
import { startSession } from "../auth/routes.js";

/** GET /auth/test-signin?discordId=&name=&next= signs in as anyone, exactly as the callback would. */
export function fakeSignInRoutes(app: Hono, now: () => Date = () => new Date()): void {
  const table = { ...ROUTE_ACTIONS, "GET /auth/test-signin": "public" as const };
  guardedRoute(app, "GET", "/auth/test-signin", async (c) => {
    const discordId = c.req.query("discordId") ?? "";
    const name = c.req.query("name") || "Test User";
    const person = await personForDiscordUser({ id: discordId, username: name, globalName: name });
    await startSession(c, person.id, now());
    return c.redirect(safeReturnPath(c.req.query("next")), 302);
  }, { table });
}
