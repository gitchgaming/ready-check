import { prisma } from "./db.js";
import type { Tx } from "./audit.js";
import { raidOff, nightHolds } from "./raidState.js";
import { SUB_GROUP } from "./lineups.js";
import type { NightKind } from "./generated/prisma/client.js";

// Which no-shows on a sign-up count for attendance (owner, 2027-01-01: "No
// shows for optional raids are still important"). A Raider's or Trial's
// no-show on a Mandatory night is marked on their place and always counts
// (nightMarks.ts). A no-show marked on a sign-up (anyone on an Optional night,
// a Freelancer brought in on a Mandatory one) counts only when, that night:
//
// - the night was held (not removed or cancelled, started, with a raid on it
//   that was on or ran),
// - their sign-up still stood (cancelling before the night leaves nothing),
// - and they were put in the lineup: a published spot, not a sub, in a raid
//   that ran that night, as the lineup stood when the night began. The first
//   publish after the start saves that (NightLineup.startSpots, lineups.ts),
//   so swapping someone out for a no-show keeps theirs counting, and a lineup
//   first published after the start puts nobody in. Until then the published
//   spots are still the start's.
//
// Not signing up never counts, nor does Excused. A sign-up may be Excused only
// when they were in that same lineup (`inStartLineup`; owner, 2027-01-02), and
// an excused sign-up is left out of the attendance card.
// This is only the rule: the attendance card, the sign-up card and the
// lineup's Last 4 weeks line read it, and no screen decides it.

export interface CountedNoShow {
  raidNightId: string;
  personId: string;
  teamId: string;
  kind: NightKind;
  startsAt: Date;
  /** The night's lockout week. */
  weekStart: Date;
}

/** Sign-up no-shows that count, oldest first, for these people: on one team's nights or any of a guild's, from `from` (a week start) to `now`. */
export async function countedSignUpNoShows(
  where: { teamId?: string; guildId?: string; personIds: readonly string[]; from?: Date; now?: Date },
  db: Tx | typeof prisma = prisma,
): Promise<CountedNoShow[]> {
  if (where.personIds.length === 0) return [];
  const personIds = [...new Set(where.personIds)];
  const marks = await db.nightMark.findMany({
    where: {
      mark: "NO_SHOW",
      teamMemberId: null,
      personId: { in: personIds },
      ...(where.guildId ? { guildId: where.guildId } : {}),
      ...(where.teamId ? { teamId: where.teamId } : {}),
      night: { removedAt: null, cancelledAt: null, startsAt: { lte: where.now ?? new Date() }, ...(where.from ? { weekStart: { gte: where.from } } : {}) },
    },
    select: {
      raidNightId: true,
      personId: true,
      night: {
        select: {
          id: true,
          teamId: true,
          kind: true,
          startsAt: true,
          weekStart: true,
          raids: { where: { removedAt: null }, select: { id: true, cancelledAt: true, closedAt: true, satOutNightId: true } },
          runs: { select: { raidId: true } },
          lineup: { select: { startSpots: true } },
        },
      },
    },
  });
  const held = marks.filter((m) => nightHolds(m.night));
  if (held.length === 0) return [];
  const nightIds = [...new Set(held.map((m) => m.raidNightId))];
  const [ups, spots] = await Promise.all([
    db.signUp.findMany({ where: { raidNightId: { in: nightIds }, personId: { in: personIds }, endedAt: null }, select: { raidNightId: true, personId: true, broughtInAt: true } }),
    db.lineupSpot.findMany({
      where: { raidNightId: { in: nightIds }, personId: { in: personIds }, published: true, group: { not: SUB_GROUP } },
      select: { raidNightId: true, raidId: true, personId: true },
    }),
  ]);
  const key = (nightId: string, personId: string) => `${nightId}:${personId}`;
  const upBy = new Map(ups.map((u) => [key(u.raidNightId, u.personId), u]));
  /** The night's placed spots at its start: the saved ones once a publish after the start has saved them, else today's. */
  const placed = (night: (typeof held)[number]["night"], personId: string): { raidId: string }[] => {
    const saved = night.lineup?.startSpots;
    if (Array.isArray(saved)) return (saved as { raidId?: unknown; personId?: unknown }[]).filter((s) => s.personId === personId && typeof s.raidId === "string") as { raidId: string }[];
    return spots.filter((s) => s.raidNightId === night.id && s.personId === personId);
  };
  return held
    .filter((m) => {
      const up = upBy.get(key(m.raidNightId, m.personId));
      // On a Mandatory night a sign-up stays on the bench until brought in.
      if (!up || (m.night.kind === "MANDATORY" && !up.broughtInAt)) return false;
      const ran = new Set([...m.night.raids.filter((r) => !raidOff(r, m.night)).map((r) => r.id), ...m.night.runs.map((r) => r.raidId)]);
      return placed(m.night, m.personId).some((s) => ran.has(s.raidId));
    })
    .map((m) => ({ raidNightId: m.raidNightId, personId: m.personId, teamId: m.night.teamId, kind: m.night.kind, startsAt: m.night.startsAt, weekStart: m.night.weekStart }))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.raidNightId.localeCompare(b.raidNightId));
}

/**
 * Whether someone had a published spot, not a sub, in a raid that ran on a started night, as the
 * lineup stood at its start: the same test `countedSignUpNoShows` applies. Only they may be Excused
 * on a sign-up (owner, 2027-01-02), as only their no-show would count.
 */
export async function inStartLineup(db: Tx | typeof prisma, raidNightId: string, personId: string): Promise<boolean> {
  return (await startLineupOf(db, raidNightId)).has(personId);
}

/** Everyone `inStartLineup` holds for a night, in one read. */
export async function startLineupOf(db: Tx | typeof prisma, raidNightId: string): Promise<Set<string>> {
  const night = await db.raidNight.findUnique({
    where: { id: raidNightId },
    select: {
      id: true,
      startsAt: true,
      raids: { where: { removedAt: null }, select: { id: true, cancelledAt: true, closedAt: true, satOutNightId: true } },
      runs: { select: { raidId: true } },
      lineup: { select: { startSpots: true } },
    },
  });
  if (!night) return new Set();
  const ran = new Set([...night.raids.filter((r) => !raidOff(r, night)).map((r) => r.id), ...night.runs.map((r) => r.raidId)]);
  const saved = night.lineup?.startSpots;
  if (Array.isArray(saved))
    return new Set(
      (saved as { raidId?: unknown; personId?: unknown }[]).flatMap((s) => (typeof s.personId === "string" && typeof s.raidId === "string" && ran.has(s.raidId) ? [s.personId] : [])),
    );
  const spots = await db.lineupSpot.findMany({ where: { raidNightId, published: true, group: { not: SUB_GROUP } }, select: { raidId: true, personId: true } });
  return new Set(spots.filter((s) => ran.has(s.raidId)).map((s) => s.personId));
}
