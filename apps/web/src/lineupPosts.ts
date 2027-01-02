import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { postLineupNow, PostNowRefused, type LineupDiscord } from "@ready-check/core/lineupPosts.js";
import { TeamRemoved } from "@ready-check/core/teams.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// Post to Discord now (owner, 2027-01-01): a published night's final raids,
// or one published raid, go up in Discord before the 24 hours
// (lineup.manage, officers). Every rule is core's.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();

export type PostNowResponse = LineupDiscord;

const nightTarget = async (c: Context): Promise<Target> => {
  const parsed = uuid.safeParse(c.req.param("raidNightId"));
  const row = await prisma.raidNight.findUnique({ where: { id: parsed.success ? parsed.data : NIL_UUID }, select: { teamId: true, guildId: true } });
  return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID };
};

const STATUS: Partial<Record<string, 400 | 404>> = { bad_request: 400, not_found: 404 };

export function lineupPostRoutes(app: Hono): void {
  guardedRoute(app, "POST", "/api/raid-nights/:raidNightId/lineup/post-now", async (c) => {
    const body: unknown = await c.req.json().catch(() => ({}));
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
    try {
      const answer: PostNowResponse = await postLineupNow(siteContext(c).directory, actorFor(signedIn(c)), {
        raidNightId: c.req.param("raidNightId"),
        raidId: (body as Record<string, unknown>).raidId,
      });
      return c.json(answer);
    } catch (err) {
      if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
      if (err instanceof PostNowRefused) return c.json({ error: err.code }, STATUS[err.code] ?? 409);
      if (err instanceof TeamRemoved) return c.json({ error: "team_removed" }, 404);
      throw err;
    }
  }, { target: nightTarget });
}
