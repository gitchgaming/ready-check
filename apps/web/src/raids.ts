import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import type { Target } from "@ready-check/core/accessControl.js";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import { NothingToChange } from "@ready-check/core/teams.js";
import {
  addWeeklyNight,
  addWeeklyRaid,
  RaidRefused,
  removeWeeklyNight,
  moveWeeklyRaid,
  removeWeeklyRaid,
  setWeeklyRaidTitle,
  weeklyNights,
} from "@ready-check/core/raidNights.js";
import { INSTANCE_CODES, RAID_INSTANCES } from "@ready-check/core/raidInstances.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// The setup wizard's raid steps: a team's weekly nights and the raids on
// them, with optional titles. Every rule is core's (raidNights.ts, behind
// raid.view and raid.manage); the guild and team come from the records.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

/** The nights, and the raids that can be added (WoW Forever's, each at its one size), so the page never keeps its own list. */
export type WeeklyNightsResponse = Awaited<ReturnType<typeof weeklyNights>> & { instances: { code: string; name: string; size: number; bosses: number }[] };
// Largest first, as a night runs (owner, 2026-12-30).
const INSTANCES = INSTANCE_CODES.map((code) => ({ code, name: RAID_INSTANCES[code].name, size: RAID_INSTANCES[code].size, bosses: RAID_INSTANCES[code].bosses })).sort(
  (a, b) => b.size - a.size,
);

/** The target of a team, a weekly night or a weekly raid, read from its row; unknown checks against no guild (403). */
const targets = {
  team: async (c: Context): Promise<Target> => {
    const row = await prisma.team.findUnique({ where: { id: idParam(c, "teamId") }, select: { id: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.id ?? NIL_UUID };
  },
  night: async (c: Context): Promise<Target> => {
    const row = await prisma.teamNight.findUnique({ where: { id: idParam(c, "teamNightId") }, select: { teamId: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID };
  },
  raid: async (c: Context): Promise<Target> => {
    const row = await prisma.teamRaid.findUnique({ where: { id: idParam(c, "teamRaidId") }, select: { teamId: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID };
  },
};

async function bodyOf(c: Context): Promise<Record<string, unknown> | undefined> {
  const body: unknown = await c.req.json().catch(() => undefined);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
}

/** A refusal in core's words (RAID_REFUSALS codes); anything else throws. */
function refusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof RaidRefused) return c.json({ error: err.code }, err.code === "bad_input" ? 400 : err.code === "not_found" || err.code === "team_removed" ? 404 : 409);
  throw err;
}

export function raidRoutes(app: Hono): void {
  const run = (work: (c: Context) => Promise<Response>) => async (c: Context) => {
    try {
      return await work(c);
    } catch (err) {
      if (err instanceof NothingToChange) return c.json({ ok: true });
      return refusal(c, err);
    }
  };
  const ctx = (c: Context) => ({ directory: siteContext(c).directory, actor: actorFor(signedIn(c)) });

  guardedRoute(
    app,
    "GET",
    "/api/teams/:teamId/nights",
    run(async (c) => {
      const { directory, actor } = ctx(c);
      const answer: WeeklyNightsResponse = { ...(await weeklyNights(directory, actor, idParam(c, "teamId"))), instances: INSTANCES };
      return c.json(answer);
    }),
    { target: targets.team },
  );

  guardedRoute(
    app,
    "POST",
    "/api/teams/:teamId/nights",
    run(async (c) => {
      const body = await bodyOf(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      const { directory, actor } = ctx(c);
      const night = await addWeeklyNight(directory, actor, { teamId: idParam(c, "teamId"), weekday: body.weekday, hour: body.hour, minute: body.minute, lengthMinutes: body.lengthMinutes });
      return c.json({ night: { id: night.id } }, 201);
    }),
    { target: targets.team },
  );

  guardedRoute(
    app,
    "DELETE",
    "/api/nights/:teamNightId",
    run(async (c) => {
      const { directory, actor } = ctx(c);
      await removeWeeklyNight(directory, actor, idParam(c, "teamNightId"));
      return c.json({ ok: true });
    }),
    { target: targets.night },
  );

  guardedRoute(
    app,
    "POST",
    "/api/nights/:teamNightId/raids",
    run(async (c) => {
      const body = await bodyOf(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      const { directory, actor } = ctx(c);
      const raid = await addWeeklyRaid(directory, actor, { teamNightId: idParam(c, "teamNightId"), instance: body.instance, title: body.title });
      return c.json({ raid: { id: raid.id } }, 201);
    }),
    { target: targets.night },
  );

  guardedRoute(
    app,
    "PATCH",
    "/api/raids/:teamRaidId",
    run(async (c) => {
      const body = await bodyOf(c);
      if (!body || !("title" in body)) return c.json({ error: "bad_request" }, 400);
      const { directory, actor } = ctx(c);
      await setWeeklyRaidTitle(directory, actor, { teamRaidId: idParam(c, "teamRaidId"), title: body.title });
      return c.json({ ok: true });
    }),
    { target: targets.raid },
  );

  // Its usual night, from the next lockout on.
  guardedRoute(
    app,
    "POST",
    "/api/raids/:teamRaidId/move",
    run(async (c) => {
      const body = await bodyOf(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      const { directory, actor } = ctx(c);
      await moveWeeklyRaid(directory, actor, { teamRaidId: idParam(c, "teamRaidId"), toTeamNightId: body.toTeamNightId });
      return c.json({ ok: true });
    }),
    { target: targets.raid },
  );

  guardedRoute(
    app,
    "DELETE",
    "/api/raids/:teamRaidId",
    run(async (c) => {
      const { directory, actor } = ctx(c);
      await removeWeeklyRaid(directory, actor, idParam(c, "teamRaidId"));
      return c.json({ ok: true });
    }),
    { target: targets.raid },
  );
}
