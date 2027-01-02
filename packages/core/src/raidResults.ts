import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited, NothingToChange } from "./teams.js";
import { bossTotal } from "./raidInstances.js";
import { asUuid, lockNights, lockRaid, lockTeamForRaids, RaidRefused, teamOf, weekStartOf } from "./raidNights.js";
import { lastRun, nextNightInTx, PLACED_INCLUDE, putOnNightInTx } from "./raidPlacing.js";
import { raidOff } from "./raidState.js";
import type { Raid, RaidRun } from "./generated/prisma/client.js";

// Lockout planning, step 1: how a raid went, and closing one. After a night,
// officers pick how many bosses are down (RaidRun.bossesDown, counted over
// the lockout so far); all is Cleared, some Not finished, none No kills, and
// no answer Not filled in. A raid has one RaidRun for each night it ran, so
// moving it on keeps what happened. Close means no more tries this lockout;
// at the reset every raid counts as closed, with no job to do it, and its
// results can still be corrected. All behind raid.manage.

type Lockout = { weekStart: Date };
type Clock = Parameters<typeof weekStartOf>[0];

/** Whether a raid's lockout has ended: it's closed then, whatever closedAt says. */
export const lockoutOver = (clock: Clock, raid: Lockout, now = new Date()): boolean => weekStartOf(clock, now) > raid.weekStart;

export const isClosed = (clock: Clock, raid: Lockout & { closedAt: Date | null }, now = new Date()): boolean => raid.closedAt !== null || lockoutOver(clock, raid, now);

export type RaidResult = "CLEARED" | "NOT_FINISHED" | "NO_KILLS" | "NOT_FILLED_IN";

/** What a night's bosses down mean. */
export function resultOf(run: { bossesDown: number | null; bossTotal: number | null } | null | undefined): RaidResult {
  if (!run || run.bossesDown === null) return "NOT_FILLED_IN";
  if (run.bossesDown === 0) return "NO_KILLS";
  return run.bossesDown === run.bossTotal ? "CLEARED" : "NOT_FINISHED";
}

const personId = (actor: Actor) => (actor.kind === "person" ? actor.person.id : null);

async function lockedRaid(tx: Tx, id: string) {
  const peek = await tx.raid.findUniqueOrThrow({ where: { id }, select: { raidNightId: true } });
  await lockNights(tx, [peek.raidNightId]);
  await lockRaid(tx, id);
  const raid = await tx.raid.findUniqueOrThrow({ where: { id }, include: PLACED_INCLUDE });
  if (raid.removedAt) throw new RaidRefused("not_found");
  return raid;
}

/**
 * Saves how many bosses were down after one of the raid's nights, or null to
 * leave it blank again. The night is where the raid is now or one it ran on
 * earlier, and must have started. Bosses down never go down from one night to
 * the next. Works after the reset too, for corrections.
 *
 * While the lockout runs, the result also says where the raid goes: one with
 * bosses left moves to the next Mandatory night (nextNightInTx), unless it's
 * closed. Correcting it to all down takes it back off a night that hasn't
 * started, and so does blanking one that its result had moved. A blank raid
 * stays on its night.
 */
export async function setRaidResult(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidId: unknown; raidNightId: unknown; bossesDown: unknown },
): Promise<{ run: RaidRun | null; before: number | null; movedTo: string | null }> {
  const id = asUuid(input.raidId);
  const nightId = asUuid(input.raidNightId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  const down = input.bossesDown;
  if (down !== null && (!Number.isInteger(down) || (down as number) < 0)) throw new RaidRefused("bad_input");
  const bossesDown = down as number | null;
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const raid = await lockedRaid(tx, id);
    const here = raid.raidNightId === nightId;
    const run = raid.runs.find((r) => r.raidNightId === nightId);
    if (!here && !run) throw new RaidRefused("not_found");
    if (raid.cancelledAt) throw new RaidRefused("raid_cancelled");
    const now = new Date();
    if (here && raid.night.removedAt) throw new RaidRefused("not_found");
    if (here && raid.night.cancelledAt) throw new RaidRefused("night_cancelled");
    const startsAt = here ? raid.night.startsAt : run!.night.startsAt;
    if (startsAt > now) throw new RaidRefused("not_started");
    // A night keeps the boss count it was saved with.
    const total = run?.bossTotal ?? bossTotal(raid.instance);
    if (total === null) throw new RaidRefused("no_bosses");
    if (bossesDown !== null) {
      if (bossesDown > total) throw new RaidRefused("bad_input");
      for (const other of raid.runs) {
        if (other.raidNightId === nightId || other.bossesDown === null) continue;
        if (other.night.startsAt < startsAt && bossesDown < other.bossesDown) throw new RaidRefused("fewer_than_before");
        if (other.night.startsAt > startsAt && bossesDown > other.bossesDown) throw new RaidRefused("more_than_after");
      }
    }
    const before = run?.bossesDown ?? null;
    if (before === bossesDown) throw new NothingToChange({ run: run ?? null, before, movedTo: null });
    const recordedById = personId(actor);
    // Blank on the night it's still on needs no row; one it has left keeps its row, as it did run there,
    // and so does one whose Who was in an officer set, so filling it in again brings that list back (QA).
    const saved =
      bossesDown === null && here && !run!.whoSetAt
        ? (await tx.raidRun.delete({ where: { id: run!.id } }), null)
        : run
          ? await tx.raidRun.update({ where: { id: run.id }, data: { bossesDown, recordedById } })
          : await tx.raidRun.create({ data: { guildId: team.guildId, teamId, raidId: id, raidNightId: nightId, weekStart: raid.weekStart, bossesDown, bossTotal: total, recordedById } });
    let movedTo: string | null = null;
    if (!lockoutOver(team.guild, raid, now)) {
      const left = bossesDown !== null && bossesDown < total;
      if (here && left && !raid.closedAt) movedTo = (await nextNightInTx(tx, raid, now)) ?? null;
      const waiting = !here && (raid.night.startsAt > now || raid.night.cancelledAt !== null || raid.night.removedAt !== null);
      if (waiting && lastRun(raid.runs)!.raidNightId === nightId && (bossesDown === total || (bossesDown === null && raid.autoMoved))) movedTo = nightId;
      if (movedTo) await putOnNightInTx(tx, raid, movedTo, here, now);
    }
    return {
      result: { run: bossesDown === null && movedTo === nightId && !saved?.whoSetAt ? null : saved, before, movedTo },
      entry: {
        action: "raid.result",
        guildId: team.guildId,
        teamId,
        targetIds: [id, nightId, ...(movedTo && movedTo !== nightId ? [movedTo] : [])],
        change: { before: { bossesDown: before }, after: { bossesDown }, bossTotal: total, ...(movedTo ? { movedTo } : {}) },
      },
    };
  });
}

async function setClosed(directory: MemberDirectory, actor: Actor, raidId: unknown, close: boolean): Promise<Raid> {
  const id = asUuid(raidId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const raid = await lockedRaid(tx, id);
    const now = new Date();
    if (raid.cancelledAt) throw new RaidRefused("raid_cancelled");
    if (lockoutOver(team.guild, raid, now)) throw new RaidRefused("lockout_over");
    if (Boolean(raid.closedAt) === close) throw new NothingToChange(raid);
    // Reopened after a start it was closed for: that night still didn't have it.
    const satOut = !close && raidOff(raid, raid.night) && raid.night.startsAt <= now;
    const row = await tx.raid.update({
      where: { id },
      data: { closedAt: close ? now : null, closedById: close ? personId(actor) : null, ...(satOut ? { satOutNightId: raid.raidNightId } : {}), version: { increment: 1 } },
    });
    // An unfinished raid reopened on a night that's over goes on as its result would have sent it.
    const stopped = resultOf(raid.runs.find((r) => r.raidNightId === raid.raidNightId));
    const next = !close && (stopped === "NOT_FINISHED" || stopped === "NO_KILLS") ? await nextNightInTx(tx, raid, now) : undefined;
    if (next) {
      const moved = await putOnNightInTx(tx, { ...raid, closedAt: null }, next, true, now);
      return { result: moved, entry: { action: "raid.reopen", guildId: team.guildId, teamId, targetIds: [id, raid.raidNightId, next], change: { movedTo: next } } };
    }
    return { result: row, entry: { action: close ? "raid.close" : "raid.reopen", guildId: team.guildId, teamId, targetIds: [id, raid.raidNightId] } };
  });
}

/** Closes a raid for its lockout: no more tries. Before its night starts, that night isn't held for it; after, it was. */
export const closeRaid = (d: MemberDirectory, a: Actor, id: unknown) => setClosed(d, a, id, true);
export const reopenRaid = (d: MemberDirectory, a: Actor, id: unknown) => setClosed(d, a, id, false);
