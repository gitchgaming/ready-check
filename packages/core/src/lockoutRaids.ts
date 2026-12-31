import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { asUuid, nightOver, weekStartOf } from "./raidNights.js";
import { bossTotal, instanceName, RAID_ORDER, raidNames } from "./raidInstances.js";
import { lastRun } from "./raidPlacing.js";
import { lockoutOver, resultOf, type RaidResult } from "./raidResults.js";
import { raidOff } from "./raidState.js";
import type { Prisma } from "./generated/prisma/client.js";

// A lockout's raids as the pages show them. A raid is on the night it's on
// now and on every night it already ran (its RaidRuns), so moving it on
// never empties the night it was at. Read by lockout, not by night, as a raid
// on a removed night belongs to no night the pages list.

/** What officers can do with a raid now: move or close it, reopen it, or restore one cancelled before Close replaced that. */
export type RaidControls = "OPEN" | "CLOSED" | "CANCELLED";

interface NamedRaid {
  id: string;
  instance: string;
  /** The raid's own name ("Barrow Deeps 1" when the lockout has more than one untitled one). */
  name: string;
  kind: string;
  size: number;
  title: string | null;
  /** Tells a lockout's untitled raids of one kind apart. */
  number: number | null;
}

interface LiveRaid extends NamedRaid {
  weekly: boolean;
  /** How many bosses it has; null for a retired raid, which has no results. */
  bosses: number | null;
  /** Where it is now; null while it waits for a night (No night yet). */
  now: { nightId: string; startsAt: Date } | null;
  /** The earlier night it came from: the last one it ran on, or its usual one. */
  movedFrom: Date | null;
  controls: RaidControls | null;
  /** The night a move can still be undone to, though it has started: the last one it ran on, until that is over. */
  backTo: string | null;
  /** Added by hand and never run, so it can be removed. */
  removable: boolean;
}

/** A raid on one of its nights. */
export interface PageRaid extends LiveRaid {
  /** It isn't run on this night: the night or the raid was cancelled, or it was closed before the start. */
  cancelled: boolean;
  /** An officer closed it for the lockout. */
  closed: boolean;
  /** False on a night it ran on and has moved on from. */
  here: boolean;
  /** Bosses down over the lockout: after the nights before this one, and after this one. Null when not filled in. */
  before: number | null;
  down: number | null;
  /** How it went, once the night has started. */
  result: RaidResult | null;
}

/** A raid across its lockout, for the lockout's own list and No night yet. */
export interface LockoutRaid extends LiveRaid {
  /** Its usual weekday (1 is Monday); null for one added by hand. */
  usual: number | null;
  down: number | null;
  state: RaidResult | "NOT_STARTED" | "CLOSED" | "CANCELLED";
}

export type WeeklyPageRaid = NamedRaid;

export const nameRaid = (raid: { id: string; instance: string; size: number; title: string | null; number: number | null }): NamedRaid => ({
  id: raid.id,
  instance: raid.instance,
  name: raidNames([raid])[0]!.name,
  kind: instanceName(raid.instance),
  size: raid.size,
  title: raid.title,
  number: raid.title ? null : raid.number,
});

const RAID_INCLUDE = {
  night: true,
  runs: { include: { night: { select: { startsAt: true, lengthMinutes: true } } } },
  usual: { select: { weekday: true } },
} as const;
type RaidRow = Prisma.RaidGetPayload<{ include: typeof RAID_INCLUDE }>;
type Night = { id: string; startsAt: Date; cancelledAt: Date | null; teamNightId: string | null };

export interface Lockouts {
  on(night: Night): PageRaid[];
  inWeek(weekStart: Date): LockoutRaid[];
}

/** Reads the raids of a team's lockouts, for its nights and its lists. */
export async function readLockouts(teamId: string, clock: Parameters<typeof weekStartOf>[0], weekStarts: Date[], now: Date): Promise<Lockouts> {
  const where = { teamId, weekStart: { in: weekStarts } };
  const [rows, nights] = await Promise.all([
    prisma.raid.findMany({ where: { ...where, removedAt: null }, orderBy: RAID_ORDER, include: RAID_INCLUDE }),
    prisma.raidNight.findMany({ where, select: { id: true, teamNightId: true, weekStart: true, startsAt: true, kind: true, cancelledAt: true, removedAt: true } }),
  ]);
  const usualNight = new Map(nights.filter((n) => n.teamNightId).map((n) => [`${n.teamNightId}|${n.weekStart.getTime()}`, n.startsAt]));
  const mandatoryLeft = new Set(nights.filter((n) => n.kind === "MANDATORY" && !n.cancelledAt && !n.removedAt && n.startsAt > now).map((n) => n.weekStart.getTime()));

  /** What's true of a raid whichever night it's seen from; `at` is that night, for where it came from. */
  const live = (raid: RaidRow, at: Pick<Night, "id" | "startsAt" | "teamNightId">): LiveRaid => {
    const last = lastRun(raid.runs);
    const over = lockoutOver(clock, raid, now);
    const cleared = raid.runs.some((r) => resultOf(r) === "CLEARED");
    const started = raid.night.startsAt <= now;
    const nightGone = raid.night.cancelledAt !== null || raid.night.removedAt !== null;
    const stopped = resultOf(raid.runs.find((r) => r.raidNightId === raid.raidNightId));
    // An unfinished raid whose night is over has no night while a later Mandatory one could take it
    // (it was full, or came back since), and neither has one that sat its night out.
    const passed = started && !over && (raid.satOutNightId === raid.raidNightId || ((stopped === "NOT_FINISHED" || stopped === "NO_KILLS") && mandatoryLeft.has(raid.weekStart.getTime())));
    const earlier = lastRun(raid.runs.filter((r) => r.raidNightId !== at.id && r.night.startsAt < at.startsAt));
    const moved = raid.teamNightId && raid.teamNightId !== at.teamNightId ? usualNight.get(`${raid.teamNightId}|${raid.weekStart.getTime()}`) : undefined;
    return {
      ...nameRaid(raid),
      weekly: raid.teamRaidId !== null,
      bosses: bossTotal(raid.instance),
      now: nightGone || passed ? null : { nightId: raid.raidNightId, startsAt: raid.night.startsAt },
      movedFrom: earlier?.night.startsAt ?? moved ?? null,
      controls: over || cleared ? null : raid.cancelledAt ? (started ? null : "CANCELLED") : raid.closedAt ? "CLOSED" : "OPEN",
      backTo: last && last.raidNightId !== raid.raidNightId && (!started || nightGone) && !nightOver(last.night, now) ? last.raidNightId : null,
      removable: raid.teamRaidId === null && raid.runs.length === 0 && !started,
    };
  };

  return {
    on: (night) =>
      rows
        .filter((r) => r.raidNightId === night.id || r.runs.some((x) => x.raidNightId === night.id))
        .map((raid) => {
          const run = raid.runs.find((r) => r.raidNightId === night.id);
          const before = raid.runs.filter((r) => r.night.startsAt < night.startsAt && r.bossesDown !== null).map((r) => r.bossesDown!);
          const cancelled = !run && (night.cancelledAt !== null || raidOff(raid, night));
          const bosses = run?.bossTotal ?? bossTotal(raid.instance);
          return {
            ...live(raid, night),
            bosses,
            cancelled,
            closed: raid.closedAt !== null,
            here: raid.raidNightId === night.id,
            before: before.length ? Math.max(...before) : null,
            down: run?.bossesDown ?? null,
            result: night.startsAt <= now && !cancelled && bosses !== null ? resultOf(run) : null,
          };
        }),
    inWeek: (weekStart) =>
      rows
        .filter((r) => r.weekStart.getTime() === weekStart.getTime())
        .map((raid) => {
          const filled = lastRun(raid.runs.filter((r) => r.bossesDown !== null));
          const ran = raid.runs.length > 0 || (raid.night.startsAt <= now && !raid.night.cancelledAt && !raid.night.removedAt && !raidOff(raid, raid.night));
          const result = resultOf(filled);
          return {
            ...live(raid, raid.night),
            usual: raid.usual?.weekday ?? null,
            down: filled?.bossesDown ?? null,
            state: raid.cancelledAt ? "CANCELLED" : result === "CLEARED" ? result : raid.closedAt ? "CLOSED" : ran ? result : "NOT_STARTED",
          };
        }),
  };
}

export interface LockoutResult {
  raid: PageRaid;
  /** The last night it was on that has started: the one its result is for. */
  nightId: string;
  startsAt: Date;
}

/** This lockout's raids that have been on a night, largest first, each with its latest: what /results fills in (raid.manage). */
export async function lockoutResults(directory: MemberDirectory, actor: Actor, teamIdRaw: unknown, now = new Date()): Promise<{ weekStart: Date; timezone: string; results: LockoutResult[] }> {
  const teamId = asUuid(teamIdRaw);
  await authorize(directory, actor, "raid.manage", { teamId });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { guild: true } });
  const weekStart = weekStartOf(team.guild, now);
  const [nights, lockouts] = await Promise.all([
    prisma.raidNight.findMany({ where: { teamId, weekStart, removedAt: null, startsAt: { lte: now } }, orderBy: [{ startsAt: "asc" }, { id: "asc" }] }),
    readLockouts(teamId, team.guild, [weekStart], now),
  ]);
  const latest = new Map<string, LockoutResult>();
  for (const night of nights) for (const raid of lockouts.on(night)) if (raid.result !== null) latest.set(raid.id, { raid, nightId: night.id, startsAt: night.startsAt });
  return { weekStart, timezone: team.guild.timezone, results: lockouts.inWeek(weekStart).flatMap((r) => latest.get(r.id) ?? []) };
}
