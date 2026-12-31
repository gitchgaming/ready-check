import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited, NothingToChange } from "./teams.js";
import { bossTotal } from "./raidInstances.js";
import { asUuid, lockNights, lockRaid, lockTeamShare, RaidRefused, teamOf, weekStartOf } from "./raidNights.js";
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
  const raid = await tx.raid.findUniqueOrThrow({ where: { id }, include: { night: true, runs: { include: { night: { select: { startsAt: true } } } } } });
  // Moved between the look and the locks: its new night isn't locked, so the caller tries again.
  if (raid.removedAt || raid.raidNightId !== peek.raidNightId) throw new RaidRefused("not_found");
  return raid;
}

/**
 * Saves how many bosses were down after one of the raid's nights, or null to
 * leave it blank again. The night is where the raid is now or one it ran on
 * earlier, and must have started. Bosses down never go down from one night to
 * the next. Works after the reset too, for corrections.
 */
export async function setRaidResult(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidId: unknown; raidNightId: unknown; bossesDown: unknown },
): Promise<{ run: RaidRun | null; before: number | null }> {
  const id = asUuid(input.raidId);
  const nightId = asUuid(input.raidNightId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  const down = input.bossesDown;
  if (down !== null && (!Number.isInteger(down) || (down as number) < 0)) throw new RaidRefused("bad_input");
  const bossesDown = down as number | null;
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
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
    if (before === bossesDown) throw new NothingToChange({ run: run ?? null, before });
    const recordedById = personId(actor);
    // Blank on the night it's still on needs no row; one it has left keeps its row, as it did run there.
    const saved =
      bossesDown === null && here
        ? (await tx.raidRun.delete({ where: { id: run!.id } }), null)
        : run
          ? await tx.raidRun.update({ where: { id: run.id }, data: { bossesDown, recordedById } })
          : await tx.raidRun.create({ data: { guildId: team.guildId, teamId, raidId: id, raidNightId: nightId, weekStart: raid.weekStart, bossesDown, bossTotal: total, recordedById } });
    // Closed before the start, yet it has a result: it ran after all, so it stays closed from now instead.
    if (here && raidOff(raid, raid.night)) {
      await tx.raid.update({ where: { id }, data: { satOutNightId: null, ...(raid.closedAt ? { closedAt: now } : {}), version: { increment: 1 } } });
    }
    return {
      result: { run: saved, before },
      entry: { action: "raid.result", guildId: team.guildId, teamId, targetIds: [id, nightId], change: { before: { bossesDown: before }, after: { bossesDown }, bossTotal: total } },
    };
  });
}

async function setClosed(directory: MemberDirectory, actor: Actor, raidId: unknown, close: boolean): Promise<Raid> {
  const id = asUuid(raidId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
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
    return { result: row, entry: { action: close ? "raid.close" : "raid.reopen", guildId: team.guildId, teamId, targetIds: [id, raid.raidNightId] } };
  });
}

/** Closes a raid for its lockout: no more tries. Before its night starts, that night isn't held for it; after, it was. */
export const closeRaid = (d: MemberDirectory, a: Actor, id: unknown) => setClosed(d, a, id, true);
export const reopenRaid = (d: MemberDirectory, a: Actor, id: unknown) => setClosed(d, a, id, false);

/** Inside a move: a raid leaving a night that started keeps that night as a run, not filled in if nobody has. */
export async function keepRunInTx(
  tx: Tx,
  raid: Raid & { night: { id: string; startsAt: Date; cancelledAt: Date | null } },
  now = new Date(),
): Promise<void> {
  if (raid.night.startsAt > now || raid.night.cancelledAt || raidOff(raid, raid.night)) return;
  await tx.raidRun.createMany({
    data: [{ guildId: raid.guildId, teamId: raid.teamId, raidId: raid.id, raidNightId: raid.raidNightId, weekStart: raid.weekStart, bossTotal: bossTotal(raid.instance) }],
    skipDuplicates: true,
  });
}
