// What a raid's own times say about a night, in one place for every reader.

type RaidTimes = { cancelledAt: Date | null; closedAt: Date | null; satOutNightId: string | null };
type NightTimes = { id: string; startsAt: Date };

/** A raid that isn't run on this night: cancelled, or closed before it started. Closed after the start, it still ran. */
export const raidOff = (raid: RaidTimes, night: NightTimes): boolean =>
  raid.cancelledAt !== null || (raid.closedAt !== null && raid.closedAt < night.startsAt) || raid.satOutNightId === night.id;

/**
 * Whether a night has something to be there for: a raid on it that's on, or
 * one that ran on it and has moved since (its RaidRun). `raids` are the live
 * ones; the callers check the night itself isn't cancelled.
 */
export const nightHolds = (night: NightTimes & { raids: readonly RaidTimes[]; runs: readonly unknown[] }): boolean =>
  night.runs.length > 0 || night.raids.some((r) => !raidOff(r, night));

/** What nightHolds needs of a night. */
export const HOLDS_INCLUDE = {
  raids: { where: { removedAt: null }, select: { cancelledAt: true, closedAt: true, satOutNightId: true } },
  runs: { select: { id: true } },
} as const;
