import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { lineupSheet, LineupRefused, publishedRaid, saveLineup, undoLock } from "@ready-check/core/lineups.js";
import { lineupDiscord, type LineupDiscord } from "@ready-check/core/lineupPosts.js";
import { TeamRemoved } from "@ready-check/core/teams.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// The lineup builder's API: a night's sheet and saving or publishing it
// (lineup.manage, officers), and one raid's published lineup (night.view,
// so raiders too where they may sign in). Every rule is core's.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

/** The sheet, with what Discord shows of it (lineupPosts.ts's routes post it now). */
export type LineupSheetResponse = Awaited<ReturnType<typeof lineupSheet>> & { discord: LineupDiscord | null };
export type PublishedRaidResponse = Awaited<ReturnType<typeof publishedRaid>>;
export type SaveLineupResponse = Awaited<ReturnType<typeof saveLineup>>;

const nightTarget = async (c: Context): Promise<Target> => {
  const row = await prisma.raidNight.findUnique({ where: { id: idParam(c, "raidNightId") }, select: { teamId: true, guildId: true } });
  return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID };
};

const STATUS: Record<string, 400 | 404 | 409> = { bad_request: 400, too_many: 400, not_found: 404 };

function refusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof LineupRefused) return c.json({ error: err.code, ...err.detail }, STATUS[err.code] ?? 409);
  if (err instanceof TeamRemoved) return c.json({ error: "team_removed" }, 404);
  throw err;
}

export function lineupRoutes(app: Hono): void {
  const ctx = (c: Context) => ({ directory: siteContext(c).directory, actor: actorFor(signedIn(c)) });
  const run = (work: (c: Context) => Promise<Response>) => async (c: Context) => {
    try {
      return await work(c);
    } catch (err) {
      return refusal(c, err);
    }
  };

  guardedRoute(app, "GET", "/api/raid-nights/:raidNightId/lineup", run(async (c) => {
    const { directory, actor } = ctx(c);
    const sheet = await lineupSheet(directory, actor, { raidNightId: idParam(c, "raidNightId") });
    const answer: LineupSheetResponse = { ...sheet, discord: await lineupDiscord(sheet.night.id) };
    return c.json(answer);
  }), { target: nightTarget });

  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/lineup", run(async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
    const b = body as Record<string, unknown>;
    const { directory, actor } = ctx(c);
    const answer: SaveLineupResponse = await saveLineup(directory, actor, { raidNightId: idParam(c, "raidNightId"), version: b.version, order: b.order, spots: b.spots, publish: b.publish, publishRaids: b.publishRaids, finalOn: b.finalOn, finalOff: b.finalOff });
    return c.json(answer);
  }), { target: nightTarget });

  // Undo a lock-in: raiders see again what they saw before it, and the raid is unlocked (UX).
  guardedRoute(app, "POST", "/api/raid-nights/:raidNightId/lineup/undo-lock", run(async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
    const b = body as Record<string, unknown>;
    const { directory, actor } = ctx(c);
    const answer: SaveLineupResponse = await undoLock(directory, actor, { raidNightId: idParam(c, "raidNightId"), raidId: b.raidId, version: b.version });
    return c.json(answer);
  }), { target: nightTarget });

  guardedRoute(app, "GET", "/api/raid-nights/:raidNightId/raids/:raidId/lineup", run(async (c) => {
    const { directory, actor } = ctx(c);
    const answer: PublishedRaidResponse = await publishedRaid(directory, actor, { raidNightId: idParam(c, "raidNightId"), raidId: idParam(c, "raidId") });
    return c.json(answer);
  }), { target: nightTarget });
}
