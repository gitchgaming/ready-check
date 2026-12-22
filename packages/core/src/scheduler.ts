import { DateTime } from "luxon";
import { prisma } from "./db.js";
import type { RaidTeam } from "./generated/prisma/client.js";
import { nextOccurrence } from "./time.js";

export { nextOccurrence };

/** How many raids /schedule pages through at a time. */
export const PAGE_SIZE = 3;

/** Minimum number of future raid instances to keep generated per team. */
const MIN_FUTURE_GENERATE_COUNT = 12;

/** How long after a raid's start time before it moves into history. */
const CLOSE_GRACE_HOURS = 3;


export function nextOccurrences(
  dayOfWeek: number,
  hour: number,
  minute: number,
  timezone: string,
  count: number,
): DateTime[] {
  const now = DateTime.now();
  const results: DateTime[] = [];
  let candidate = nextOccurrence(dayOfWeek, hour, minute, timezone, now);
  for (let i = 0; i < count; i++) {
    results.push(candidate);
    candidate = candidate.plus({ weeks: 1 });
  }
  return results;
}

/**
 * The first moment after a team's final raid date: the next midnight in team time.
 * Raids starting at or after it are never generated and are removed while open.
 * Null when the team has no final raid date.
 */
export function scheduleCutoff(team: Pick<RaidTeam, "finalRaidDate" | "timezone">): DateTime | null {
  if (!team.finalRaidDate) return null;
  const day = DateTime.fromISO(team.finalRaidDate, { zone: team.timezone });
  return day.isValid ? day.plus({ days: 1 }).startOf("day") : null;
}

/** The team's final raid date as plain text, in team time: `Tuesday, Oct 27, 2026`. */
export function formatFinalRaidDate(team: Pick<RaidTeam, "finalRaidDate">): string | null {
  if (!team.finalRaidDate) return null;
  return DateTime.fromISO(team.finalRaidDate).setLocale("en-US").toFormat("cccc, MMM d, yyyy");
}

/**
 * Changes a team's timezone without moving its raids. Each weekly night becomes the
 * same moment in the new zone (Tue 8:00 PM Central → Tue 9:00 PM Eastern), so the
 * sync finds the raids it already made rather than adding new ones beside them.
 * Where the two zones change clocks on different dates, a night can only match
 * one side, so its open raids around the change shift to the night's new time,
 * keeping their call-outs. A final raid date moves later if a raid on the final
 * day would otherwise land after it. Returns the rewritten nights.
 */
export async function changeTeamTimezone(team: RaidTeam, timezone: string) {
  const now = DateTime.now();
  const slots = await prisma.raidSlot.findMany({ where: { raidTeamId: team.id } });
  const nights = slots.map((slot) => {
    const next = nextOccurrence(slot.dayOfWeek, slot.hour, slot.minute, team.timezone, now).setZone(timezone);
    return { old: slot, dayOfWeek: next.weekday, hour: next.hour, minute: next.minute };
  });

  const open = await prisma.raidInstance.findMany({ where: { raidTeamId: team.id, closed: false } });
  const taken = new Set(open.map((raid) => raid.startsAt.getTime()));
  const moves: { id: string; startsAt: Date }[] = [];
  for (const raid of open.filter((r) => !r.oneOff)) {
    const local = DateTime.fromJSDate(raid.startsAt).setZone(team.timezone);
    const night = nights.find(
      (n) => n.old.dayOfWeek === local.weekday && n.old.hour === local.hour && n.old.minute === local.minute,
    );
    if (!night) continue;
    // The night's occurrence nearest the raid: within half a week either side.
    const from = DateTime.fromJSDate(raid.startsAt).minus({ hours: 84 });
    const startsAt = nextOccurrence(night.dayOfWeek, night.hour, night.minute, timezone, from).toJSDate();
    if (startsAt.getTime() === raid.startsAt.getTime() || taken.has(startsAt.getTime())) continue;
    taken.delete(raid.startsAt.getTime());
    taken.add(startsAt.getTime());
    moves.push({ id: raid.id, startsAt });
  }

  let finalRaidDate = team.finalRaidDate;
  const oldCutoff = scheduleCutoff(team);
  const newCutoff = scheduleCutoff({ finalRaidDate, timezone });
  if (oldCutoff && newCutoff) {
    const startTimes = open.map((raid) => moves.find((m) => m.id === raid.id)?.startsAt ?? raid.startsAt);
    const kept = startTimes.filter((t) => t < oldCutoff.toJSDate()).map((t) => DateTime.fromJSDate(t).setZone(timezone));
    const last = DateTime.max(...kept);
    if (last && last >= newCutoff) finalRaidDate = last.toFormat("yyyy-MM-dd");
  }

  await prisma.$transaction([
    prisma.raidSlot.deleteMany({ where: { raidTeamId: team.id } }),
    prisma.raidSlot.createMany({
      data: nights.map((n) => ({ raidTeamId: team.id, dayOfWeek: n.dayOfWeek, hour: n.hour, minute: n.minute })),
    }),
    ...moves.map((m) => prisma.raidInstance.update({ where: { id: m.id }, data: { startsAt: m.startsAt } })),
    prisma.raidTeam.update({ where: { id: team.id }, data: { timezone, finalRaidDate } }),
  ]);

  return nights
    .map(({ dayOfWeek, hour, minute }) => ({ dayOfWeek, hour, minute }))
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.hour - b.hour || a.minute - b.minute);
}

/**
 * Ensures enough future raid instances exist and closes out expired ones. False if
 * the team is gone. The bot's `syncRaidTeam` also re-renders the team's message.
 */
export async function syncRaidInstances(teamId: string): Promise<boolean> {
  const team = await prisma.raidTeam.findUnique({ where: { id: teamId }, include: { slots: true } });
  if (!team) return false;

  const generateCount = Math.max(MIN_FUTURE_GENERATE_COUNT, team.displayCount + 1);
  const cutoff = scheduleCutoff(team);

  // Nothing runs after the final raid date: open raids past it go (their call-outs
  // cascade), and none are generated. Closed raids stay as attendance history.
  if (cutoff) {
    await prisma.raidInstance.deleteMany({
      where: { raidTeamId: team.id, closed: false, startsAt: { gte: cutoff.toJSDate() } },
    });
  }

  if (team.slots.length > 0) {
    const candidates = team.slots.flatMap((slot) =>
      nextOccurrences(slot.dayOfWeek, slot.hour, slot.minute, team.timezone, generateCount),
    );
    candidates.sort((a, b) => a.toMillis() - b.toMillis());
    const chosen = candidates.slice(0, generateCount).filter((startsAt) => !cutoff || startsAt < cutoff);

    for (const startsAt of chosen) {
      await prisma.raidInstance.upsert({
        where: { raidTeamId_startsAt: { raidTeamId: team.id, startsAt: startsAt.toJSDate() } },
        create: { raidTeamId: team.id, startsAt: startsAt.toJSDate() },
        update: {},
      });
    }
  }

  const closeBefore = DateTime.now().minus({ hours: CLOSE_GRACE_HOURS }).toJSDate();
  await prisma.raidInstance.updateMany({
    where: { raidTeamId: team.id, closed: false, startsAt: { lt: closeBefore } },
    data: { closed: true },
  });
  return true;
}

/** The next `count` open (not-yet-closed) raid instances, soonest first. */
export async function nextOpenInstances(teamId: string, count: number) {
  return prisma.raidInstance.findMany({
    where: { raidTeamId: teamId, closed: false },
    include: { attendance: true },
    orderBy: { startsAt: "asc" },
    take: count,
  });
}

export interface WindowResult {
  instances: Awaited<ReturnType<typeof fetchWindowInstances>>;
  canEarlier: boolean;
  canLater: boolean;
}

async function fetchWindowInstances(teamId: string, closed: boolean, skip: number, take: number) {
  if (take <= 0) return [];
  return prisma.raidInstance.findMany({
    where: { raidTeamId: teamId, closed },
    include: { attendance: true },
    orderBy: { startsAt: "asc" },
    skip,
    take,
  });
}

/**
 * Fetches the PAGE_SIZE raids visible at a given offset from "now", for the personal
 * /schedule view — closed (past) raids occupy negative indices, open (future)
 * raids occupy indices starting at 0. Purely computed per-call; nothing is persisted.
 */
export async function instancesForWindow(teamId: string, offset: number): Promise<WindowResult> {
  const closedCount = await prisma.raidInstance.count({ where: { raidTeamId: teamId, closed: true } });
  const openCount = await prisma.raidInstance.count({ where: { raidTeamId: teamId, closed: false } });
  const totalCount = closedCount + openCount;
  const anchorIndex = closedCount;

  const windowStart = Math.max(0, Math.min(anchorIndex + offset, Math.max(0, totalCount - 1)));
  const windowEnd = Math.min(windowStart + PAGE_SIZE, totalCount);

  const closedFrom = windowStart;
  const closedTo = Math.min(windowEnd, anchorIndex);
  const closedTake = Math.max(0, closedTo - closedFrom);

  const openFrom = Math.max(0, windowStart - anchorIndex);
  const openTo = windowEnd - anchorIndex;
  const openTake = Math.max(0, openTo - openFrom);

  const [closedInstances, openInstances] = await Promise.all([
    fetchWindowInstances(teamId, true, closedFrom, closedTake),
    fetchWindowInstances(teamId, false, openFrom, openTake),
  ]);

  return {
    instances: [...closedInstances, ...openInstances],
    canEarlier: windowStart > 0,
    canLater: windowEnd < totalCount,
  };
}

/** Clamps a requested /schedule offset so the resulting window stays within available instances. */
export async function clampOffset(teamId: string, requestedOffset: number): Promise<number> {
  const closedCount = await prisma.raidInstance.count({ where: { raidTeamId: teamId, closed: true } });
  const openCount = await prisma.raidInstance.count({ where: { raidTeamId: teamId, closed: false } });
  const totalCount = closedCount + openCount;
  const anchorIndex = closedCount;

  const windowStart = Math.max(0, Math.min(anchorIndex + requestedOffset, Math.max(0, totalCount - 1)));
  return windowStart - anchorIndex;
}
