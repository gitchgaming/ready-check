import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, actingPerson, checkAccess, type Target } from "@ready-check/core/accessControl.js";
import { nightLineupSummary, type NightLineupSummary } from "@ready-check/core/lineups.js";
import { NothingToChange, TeamRemoved } from "@ready-check/core/teams.js";
import {
  addRaid,
  cancelNight,
  moveNight,
  RaidRefused,
  removeOneOffNight,
  removeOneOffRaid,
  restoreNight,
  restoreRaid,
  updateWeeklyNight,
} from "@ready-check/core/raidNights.js";
import { moveRaid, moveRaidToNewNight } from "@ready-check/core/raidMoves.js";
import { closeRaid, reopenRaid, setRaidResult } from "@ready-check/core/raidResults.js";
import { SaveRefused, setWhoWasIn, whoWasIn } from "@ready-check/core/raidSaves.js";
import { changeNightWho, fillRaidFromNight, nightWho } from "@ready-check/core/nightWho.js";
import { AttendanceRefused, setAttendance, setAttendanceFor, setBroughtIn, setSignUp, setSignUpFor } from "@ready-check/core/callOuts.js";
import { NightNotFound } from "@ready-check/core/nightRoster.js";
import { MarkRefused, setNightMark } from "@ready-check/core/nightMarks.js";
import { nightPage, pastLockouts, schedulePage } from "@ready-check/core/schedulePage.js";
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
export type NightPageResponse = Awaited<ReturnType<typeof nightPage>> & { lineup: NightLineupSummary | null };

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
  member: async (c: Context): Promise<Target> => {
    const row = await prisma.raidNight.findUnique({ where: { id: idParam(c, "raidNightId") }, select: { teamId: true, guildId: true } });
    return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.teamId ?? NIL_UUID, memberId: idParam(c, "memberId") };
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
  if (err instanceof SaveRefused) return c.json({ error: err.code, names: err.names }, err.code === "bad_request" || err.code === "too_many" ? 400 : err.code === "not_found" ? 404 : 409);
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

  // The lockouts before this one, a few at a time (?before= the oldest shown).
  guardedRoute(app, "GET", "/api/teams/:teamId/past", run(async (c) => {
    const { directory, actor } = ctx(c);
    return c.json(await pastLockouts(directory, actor, { teamId: idParam(c, "teamId"), before: c.req.query("before") }));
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
    const raidNightId = idParam(c, "raidNightId");
    const page = await nightPage(directory, actor, { raidNightId });
    // The lineup's lines: officers get the draft's state, everyone what's published and their own place in it.
    const officer = await checkAccess(directory, actor, "lineup.manage", { teamId: page.teamId });
    // The lineup card is extra: if it fails, the night still loads, without it.
    const lineup = await nightLineupSummary(raidNightId, actingPerson(actor)?.id, officer).catch((error: unknown) => {
      console.error("The night's lineup lines failed:", error);
      return null;
    });
    const answer: NightPageResponse = { ...page, lineup };
    return c.json(answer);
  }), { target: targets.night });

  guardedRoute(app, "PATCH", "/api/raid-nights/:raidNightId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    await moveNight(directory, actor, { raidNightId: idParam(c, "raidNightId"), date: b.date, hour: b.hour, minute: b.minute, lengthMinutes: b.lengthMinutes, kind: b.kind });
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

  // A Freelancer, by their membership: signed up or not, and brought in from the bench or sent back to it.
  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/members/:memberId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const raidNightId = idParam(c, "raidNightId");
    const memberId = idParam(c, "memberId");
    if (typeof b.in === "boolean") await setBroughtIn(directory, actor, { raidNightId, memberId, in: b.in });
    else if (typeof b.signedUp === "boolean") await setSignUpFor(directory, actor, { raidNightId, memberId, on: b.signedUp });
    else return c.json({ error: "bad_request" }, 400);
    return ok(c);
  }), { target: targets.member });

  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/members/:memberId/mark", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const r = await setNightMark(directory, actor, { raidNightId: idParam(c, "raidNightId"), memberId: idParam(c, "memberId"), mark: b.mark });
    return c.json({ ok: true, mark: r.mark, before: r.before });
  }), { target: targets.member });

  // Take attendance (officers): one mark per tap; the answer names the mark before, for Undo.
  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/marks/:teamMemberId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const r = await setNightMark(directory, actor, { raidNightId: idParam(c, "raidNightId"), teamMemberId: idParam(c, "teamMemberId"), mark: b.mark });
    return c.json({ ok: true, mark: r.mark, before: r.before });
  }), { target: targets.person });

  // Restore is for raids cancelled before Close replaced Cancel.
  for (const [path, change] of [["close", closeRaid], ["reopen", reopenRaid], ["restore", restoreRaid]] as const) {
    guardedRoute(app, "POST", `/api/dated-raids/:raidId/${path}`, run(async (c) => {
      const { directory, actor } = ctx(c);
      await change(directory, actor, idParam(c, "raidId"));
      return ok(c);
    }), { target: targets.raid });
  }

  // How a raid went on one of its nights: bosses down so far, or null for blank.
  guardedRoute(app, "PUT", "/api/dated-raids/:raidId/result", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    await setRaidResult(directory, actor, { raidId: idParam(c, "raidId"), raidNightId: b.raidNightId, bossesDown: b.bossesDown });
    return ok(c);
  }), { target: targets.raid });

  // A started night's Who was in, every raid at once (the guild's to see), and one person's change (officers).
  guardedRoute(app, "GET", "/api/raid-nights/:raidNightId/who", run(async (c) => {
    const { directory, actor } = ctx(c);
    return c.json(await nightWho(directory, actor, { raidNightId: idParam(c, "raidNightId") }));
  }), { target: targets.night });

  // `from` and `to` are raid ids or null: out of one, into another, or a move. What the page showed must still stand.
  guardedRoute(app, "PUT", "/api/raid-nights/:raidNightId/who/:memberId", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    return c.json(await changeNightWho(directory, actor, { raidNightId: idParam(c, "raidNightId"), key: idParam(c, "memberId"), from: b.from ?? null, to: b.to ?? null }));
  }), { target: targets.member });

  // "Add everyone who was in": a raid with no lineup that night takes everyone there who isn't in another raid.
  guardedRoute(app, "POST", "/api/raid-nights/:raidNightId/raids/:raidId/fill", run(async (c) => {
    const { directory, actor } = ctx(c);
    return c.json(await fillRaidFromNight(directory, actor, { raidNightId: idParam(c, "raidNightId"), raidId: idParam(c, "raidId") }));
  }), { target: targets.night });

  // Who was in a raid on one of its nights (?night=), once it started: the lineup until an officer changes it. The guild sees it too; only officers change it.
  guardedRoute(app, "GET", "/api/dated-raids/:raidId/who", run(async (c) => {
    const { directory, actor } = ctx(c);
    return c.json(await whoWasIn(directory, actor, { raidId: idParam(c, "raidId"), raidNightId: c.req.query("night") }));
  }), { target: targets.raid });

  // Sets it: `keys` are the ticked guild memberships, or null to go back to the lineup.
  guardedRoute(app, "PUT", "/api/dated-raids/:raidId/who", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    return c.json(await setWhoWasIn(directory, actor, { raidId: idParam(c, "raidId"), raidNightId: b.raidNightId, keys: b.keys }));
  }), { target: targets.raid });

  // To another night of its lockout, or to a new one made for it (newNight).
  guardedRoute(app, "POST", "/api/dated-raids/:raidId/move", withBody(async (c, b) => {
    const { directory, actor } = ctx(c);
    const raidId = idParam(c, "raidId");
    if (b.newNight && typeof b.newNight === "object" && !Array.isArray(b.newNight)) {
      const n = b.newNight as Record<string, unknown>;
      await moveRaidToNewNight(directory, actor, { raidId, kind: n.kind, date: n.date, hour: n.hour, minute: n.minute, lengthMinutes: n.lengthMinutes });
    } else await moveRaid(directory, actor, { raidId, toNightId: b.toNightId });
    return ok(c);
  }), { target: targets.raid });

  guardedRoute(app, "DELETE", "/api/dated-raids/:raidId", run(async (c) => {
    const { directory, actor } = ctx(c);
    await removeOneOffRaid(directory, actor, idParam(c, "raidId"));
    return ok(c);
  }), { target: targets.raid });
}
