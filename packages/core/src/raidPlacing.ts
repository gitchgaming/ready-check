import type { Tx } from "./audit.js";
import { bossTotal } from "./raidInstances.js";
import { RAIDS_PER_NIGHT_MAX } from "./raidNights.js";
import { raidOff } from "./raidState.js";
import type { Raid, RaidNight, RaidRun } from "./generated/prisma/client.js";

// Where a raid goes inside its lockout, for an officer's Move (raidMoves.ts)
// and for a result (raidResults.ts). Callers hold the team's lock
// (lockTeamForRaids), which every change to its nights and raids takes too.

export type PlacedRaid = Raid & { night: RaidNight; runs: (RaidRun & { night: { startsAt: Date } })[] };
export const PLACED_INCLUDE = { night: true, runs: { include: { night: { select: { startsAt: true } } } } } as const;

/** The night it last ran on. */
export const lastRun = <R extends { night: { startsAt: Date } }>(runs: readonly R[]): R | undefined => [...runs].sort((a, b) => b.night.startsAt.getTime() - a.night.startsAt.getTime())[0];

/** A raid leaving a night that started keeps that night as a run, not filled in if nobody has. */
export async function keepRunInTx(tx: Tx, raid: Raid & { night: RaidNight }, now = new Date()): Promise<void> {
  const { night } = raid;
  if (night.startsAt > now || night.cancelledAt || night.removedAt || raidOff(raid, night)) return;
  await tx.raidRun.createMany({
    data: [{ guildId: raid.guildId, teamId: raid.teamId, raidId: raid.id, raidNightId: night.id, weekStart: raid.weekStart, bossTotal: bossTotal(raid.instance) }],
    skipDuplicates: true,
  });
}

/** Puts a raid on another night of its lockout, keeping the night it leaves if it ran there. */
export async function putOnNightInTx(tx: Tx, raid: PlacedRaid, nightId: string, auto: boolean, now: Date): Promise<Raid> {
  await keepRunInTx(tx, raid, now);
  // Back on a night nobody filled in: it's simply on that night again, so the blank row goes,
  // unless an officer set its Who was in, which a result filled in again brings back (QA).
  await tx.raidRun.deleteMany({ where: { raidId: raid.id, raidNightId: nightId, bossesDown: null, whoSetAt: null } });
  return tx.raid.update({ where: { id: raid.id }, data: { raidNightId: nightId, autoMoved: auto, version: { increment: 1 } } });
}

/**
 * Where an unfinished raid goes by itself: the next Mandatory night of its
 * lockout that isn't cancelled and hasn't started. Undefined with none left
 * (it stays as Not finished) or when that night is full (it reads as No
 * night yet until an officer moves it).
 */
export async function nextNightInTx(tx: Tx, raid: Raid, now: Date): Promise<string | undefined> {
  const next = await tx.raidNight.findFirst({
    where: { teamId: raid.teamId, weekStart: raid.weekStart, kind: "MANDATORY", removedAt: null, cancelledAt: null, startsAt: { gt: now } },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    select: { id: true, _count: { select: { raids: { where: { removedAt: null } } } } },
  });
  return next && next.id !== raid.raidNightId && next._count.raids < RAIDS_PER_NIGHT_MAX ? next.id : undefined;
}
