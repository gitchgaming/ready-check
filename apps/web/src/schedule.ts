import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { NothingToChange, TeamRemoved } from "@ready-check/core/teams.js";
import {
  addRaid,
  cancelNight,
  cancelRaid,
  moveNight,
  RaidRefused,
  removeOneOffNight,
  removeOneOffRaid,
  restoreNight,
  restoreRaid,
  updateWeeklyNight,
} from "@ready-check/core/raidNights.js";
import { AttendanceRefused, setAttendance, setAttendanceFor, setSignUp, setSignUpFor } from "@ready-check/core/callOuts.js";
import { NightNotFound } from "@ready-check/core/nightRoster.js";
import { MarkRefused, setNightMark } from "@ready-check/core/nightMarks.js";
import { nightPage, schedulePage } from "@ready-check/core/schedulePage.js";
import { LineupRefused, lineupByPath, lineupSheet, publishedLineup, saveLineup } from "@ready-check/core/lineups.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// The Schedule and Night pages: a team's coming weeks and weekly nights,
// Add raid (either kind), one night's raids and who's coming, moving a
// night, cancelling, restoring and removing, and call-outs and
// sign-ups. Every rule is core's; the guild and team come from the records.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

export type SchedulePageResponse = Awaited<ReturnType<typeof schedulePage>>;
export type NightPageResponse = Awaited<ReturnType<typeof nightPage>>;
export type LineupSheetResponse = Awaited<ReturnType<typeof lineupSheet>>;

const targets = {
  team: async (c: Context): Promise<Target> => {
    const row = await prisma.team.findUnique({ where: { id: idParam(c, "teamId") }, select: { id: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.id ?? NIL_UUID };
  },
  weekly: async (c: Context): Promise<Target> => {
    const row = await prisma.teamNight.findUnique({ where: { id: idParam(c, "teamNightId") }, select: { teamId: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID };
  },
  night: async (c: Context): Promise<Target> => {
    const row = await prisma.raidNight.findUnique({ where: { id: idParam(c, "raidNightId") }, select: { teamId: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID };
  },
  person: async (c: Context): Promise<Target> => {
    const row = await prisma.raidNight.findUnique({ where: { id: idParam(c, "raidNightId") }, select: { teamId: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID, teamMemberId: idParam(c, "teamMemberId") };
  },
  raid: async (c: Context): Promise<Target> => {
    const row = await prisma.raid.findUnique({ where: { id: idParam(c, "raidId") }, select: { teamId: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID };
  },
};

async function bodyOf(c: Context): Promise<Record<string, unknown> | undefined> {
  const body: unknown = await c.req.json().catch(() => undefined);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
}

function refusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof TeamRemoved) return c.json({ error: "team_removed" }, 404);
  if (err instanceof NightNotFound) return c.json({ error: "not_found" }, 404);
  if (err instanceof RaidRefused) return c.json({ error: err.code }, err.code === "bad_input" ? 400 : err.code === "not_found" || err.code === "team_removed" ? 404 : 409);
  if (err instanceof MarkRefused) return c.json({ error: err.code }, err.code === "bad_mark" ? 400 : err.code === "not_found" ? 404 : 409);
  if (err instanceof LineupRefused) return c.json({ error: err.code }, err.code === "not_found" ? 404 : err.code === "bad_spot" ? 400 : 409);
  if (err instanceof AttendanceRefused) return c.json({ error: err.code }, err.code === "not_found" || err.code === "team_removed" ? 404 : 409);
  throw err;
}

export function scheduleRoutes(app: Hono): void {
  const run = (work: (c: Context) => Promise<Response>) => async (c: Context) => {
    try {
      return await work(c);
    } catch (err) {
      if (err instanceof NothingToChange) return c.json({ ok: true });
      return refusal(c, err);
    }
  };
  const ctx = (c: Context) => ({ directory: siteContext(c).directory, actor: actorFor(signedIn(c)) });
  const withBody = (work: (c: Context, body: Record<string, unknown>) => Promise<Response>) =>
    run(async (c) => {
      const body = await bodyOf(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      return work(c, body);
    });
  const ok = (c: Context) => c.json({ ok: true });

  guardedRoute(app, "GET", "/api/teams/:teamId/schedule", run(async (c) => {
    const { directory, actor } = ctx(c);
    const answer: SchedulePageResponse = await schedulePage(directory, actor, idParam(c, "teamId"));
    return c.json(answer);
  }), { target: targets.team });

  guardedRoute(app, "POST", "/api/teams/:teamId/raids", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const r = await addRaid(directory, actor, {
      teamId: idParam(c, "teamId"),
      kind: b.kind,
      date: b.date,
      hour: b.hour,
      minute: b.minute,
      lengthMinutes: b.lengthMinutes,
      instance: b.instance,
      title: b.title,
    });
    return c.json({ raid: { id: r.raid.id }, night: { id: r.night.id }, newNight: r.newNight }, 201);
  }), { target: targets.team });

  guardedRoute(app, "PATCH", "/api/nights/:teamNightId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    await updateWeeklyNight(directory, actor, { teamNightId: idParam(c, "teamNightId"), hour: b.hour, minute: b.minute, lengthMinutes: b.lengthMinutes });
    return ok(c);
  }), { target: targets.weekly });

  guardedRoute(app, "GET", "/api/raid-nights/:raidNightId", run(async (c) => {
    const { directory, actor } = ctx(c);
    const answer: NightPageResponse = await nightPage(directory, actor, { raidNightId: idParam(c, "raidNightId") });
    return c.json(answer);
  }), { target: targets.night });

  guardedRoute(app, "PATCH", "/api/raid-nights/:raidNightId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    await moveNight(directory, actor, { raidNightId: idParam(c, "raidNightId"), date: b.date, hour: b.hour, minute: b.minute, lengthMinutes: b.lengthMinutes });
    return ok(c);
  }), { target: targets.night });

  for (const [path, change] of [["cancel", cancelNight], ["restore", restoreNight]] as const) {
    guardedRoute(app, "POST", `/api/raid-nights/:raidNightId/${path}`, run(async (c) => {
      const { directory, actor } = ctx(c);
      await change(directory, actor, idParam(c, "raidNightId"));
      return ok(c);
    }), { target: targets.night });
  }

  guardedRoute(app, "DELETE", "/api/raid-nights/:raidNightId", run(async (c) => {
    const { directory, actor } = ctx(c);
    await removeOneOffNight(directory, actor, idParam(c, "raidNightId"));
    return ok(c);
  }), { target: targets.night });

  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/me", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const raidNightId = idParam(c, "raidNightId");
    if (typeof b.out === "boolean") await setAttendance(directory, actor, { raidNightId, out: b.out });
    else if (typeof b.signedUp === "boolean") await setSignUp(directory, actor, { raidNightId, on: b.signedUp });
    else return c.json({ error: "bad_request" }, 400);
    return ok(c);
  }), { target: targets.night });

  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/people/:teamMemberId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const raidNightId = idParam(c, "raidNightId");
    const teamMemberId = idParam(c, "teamMemberId");
    if (typeof b.out === "boolean") await setAttendanceFor(directory, actor, { raidNightId, teamMemberId, out: b.out });
    else if (typeof b.signedUp === "boolean") await setSignUpFor(directory, actor, { raidNightId, teamMemberId, on: b.signedUp });
    else return c.json({ error: "bad_request" }, 400);
    return ok(c);
  }), { target: targets.person });

  // After the night (officers): one mark per tap; the answer names the mark before, for Undo.
  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/marks/:teamMemberId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const r = await setNightMark(directory, actor, { raidNightId: idParam(c, "raidNightId"), teamMemberId: idParam(c, "teamMemberId"), mark: b.mark });
    return c.json({ ok: true, mark: r.mark, before: r.before });
  }), { target: targets.person });

  // Piece 10, the lineup builder: the officers' sheet (draft, pool, attendance), Save draft and Publish night.
  guardedRoute(app, "GET", "/api/raid-nights/:raidNightId/lineup", run(async (c) => {
    const { directory, actor } = ctx(c);
    const answer: LineupSheetResponse = await lineupSheet(directory, actor, { raidNightId: idParam(c, "raidNightId") });
    return c.json(answer);
  }), { target: targets.night });

  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/lineup", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const r = await saveLineup(directory, actor, { raidNightId: idParam(c, "raidNightId"), version: b.version, order: b.order, spots: b.spots, publish: b.publish === true });
    return c.json({ ok: true, ...r });
  }), { target: targets.night });

  // The read-only lineup: only what was published, for the team's own people and officers.
  guardedRoute(app, "GET", "/api/raid-nights/:raidNightId/lineup/published", run(async (c) => {
    const { directory, actor } = ctx(c);
    return c.json({ lineup: await publishedLineup(directory, actor, { raidNightId: idParam(c, "raidNightId") }) });
  }), { target: targets.night });

  // The read-only page's stable address: /nights/<date>/<raid> on a team.
  guardedRoute(app, "GET", "/api/teams/:teamId/lineups/:date/:raid", run(async (c) => {
    const { directory, actor } = ctx(c);
    const found = await lineupByPath(directory, actor, { teamId: idParam(c, "teamId"), date: c.req.param("date"), raid: c.req.param("raid") });
    if (!found) return c.json({ error: "not_found" }, 404);
    return c.json(found);
  }), { target: targets.team });

  for (const [path, change] of [["cancel", cancelRaid], ["restore", restoreRaid]] as const) {
    guardedRoute(app, "POST", `/api/dated-raids/:raidId/${path}`, run(async (c) => {
      const { directory, actor } = ctx(c);
      await change(directory, actor, idParam(c, "raidId"));
      return ok(c);
    }), { target: targets.raid });
  }

  guardedRoute(app, "DELETE", "/api/dated-raids/:raidId", run(async (c) => {
    const { directory, actor } = ctx(c);
    await removeOneOffRaid(directory, actor, idParam(c, "raidId"));
    return ok(c);
  }), { target: targets.raid });
}
