import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited } from "./teams.js";
import { asUuid, cleanNewNight, liveIndexRace, lockNights, lockRaid, lockTeamForRaids, makeNightInTx, nightOver, notStarted, RAIDS_PER_NIGHT_MAX, RaidRefused, teamOf, type NewNight } from "./raidNights.js";
import { lastRun, PLACED_INCLUDE, putOnNightInTx, type PlacedRaid } from "./raidPlacing.js";
import { lockoutOver, resultOf } from "./raidResults.js";
import type { Raid, RaidNight } from "./generated/prisma/client.js";

// Lockout planning, step 2: an officer moves a raid anywhere in its lockout,
// from a night that started, was cancelled or was removed too, and between
// Mandatory and Optional nights. Only that lockout changes.

async function movable(tx: Tx, id: string, clock: Parameters<typeof lockoutOver>[0], alsoLock: string[], now: Date): Promise<PlacedRaid> {
  const { raidNightId } = await tx.raid.findUniqueOrThrow({ where: { id }, select: { raidNightId: true } });
  await lockNights(tx, [raidNightId, ...alsoLock]);
  await lockRaid(tx, id);
  const raid = await tx.raid.findUniqueOrThrow({ where: { id }, include: PLACED_INCLUDE });
  if (raid.removedAt) throw new RaidRefused("not_found");
  if (lockoutOver(clock, raid, now)) throw new RaidRefused("lockout_over");
  if (raid.cancelledAt) throw new RaidRefused("raid_cancelled");
  if (raid.closedAt) throw new RaidRefused("raid_closed");
  if (raid.runs.some((r) => resultOf(r) === "CLEARED")) throw new RaidRefused("raid_cleared");
  return raid;
}

/**
 * Moves a raid to another night of its team in its lockout. That night can't
 * have started, except the last one the raid ran on while that one is still
 * on: putting it back there undoes a move, while the night it's on now hasn't
 * started. A night that's over takes nothing; correcting its result covers a
 * raid that moved by mistake.
 */
export async function moveRaid(directory: MemberDirectory, actor: Actor, input: { raidId: unknown; toNightId: unknown }): Promise<Raid> {
  const id = asUuid(input.raidId);
  const toNightId = asUuid(input.toNightId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const now = new Date();
    const target = await tx.raidNight.findUnique({ where: { id: toNightId } });
    if (!target || target.removedAt || target.teamId !== teamId) throw new RaidRefused("not_found");
    const raid = await movable(tx, id, team.guild, [toNightId], now);
    if (target.id === raid.raidNightId) throw new RaidRefused("same_night");
    if (target.weekStart.getTime() !== raid.weekStart.getTime()) throw new RaidRefused("other_week");
    if (target.cancelledAt) throw new RaidRefused("night_cancelled");
    const back = !nightOver(target, now) && lastRun(raid.runs)?.raidNightId === target.id && (raid.night.startsAt > now || raid.night.cancelledAt !== null || raid.night.removedAt !== null);
    if (!back) {
      notStarted(target, now);
      if ((await tx.raid.count({ where: { raidNightId: target.id, removedAt: null } })) >= RAIDS_PER_NIGHT_MAX) throw new RaidRefused("too_many_raids");
    }
    const moved = await putOnNightInTx(tx, raid, target.id, false, now);
    return {
      result: moved,
      entry: { action: "raid.move", guildId: team.guildId, teamId, targetIds: [id, raid.raidNightId, target.id], change: { before: { raidNightId: raid.raidNightId }, after: { raidNightId: target.id } } },
    };
  });
}

/** Move's "+ New night this lockout": adds a night, Mandatory or Optional, and puts the raid on it, in one change. */
export async function moveRaidToNewNight(directory: MemberDirectory, actor: Actor, input: NewNight & { raidId: unknown }): Promise<{ raid: Raid; night: RaidNight }> {
  const id = asUuid(input.raidId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  const wanted = cleanNewNight(input);
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const now = new Date();
    const raid = await movable(tx, id, team.guild, [], now);
    const night = await makeNightInTx(tx, team, wanted, now, raid.weekStart);
    const moved = await putOnNightInTx(tx, raid, night.id, false, now);
    return {
      result: { raid: moved, night },
      entry: {
        action: "raid.move",
        guildId: team.guildId,
        teamId,
        targetIds: [id, raid.raidNightId, night.id],
        change: { before: { raidNightId: raid.raidNightId }, after: { raidNightId: night.id, newNight: true, kind: night.kind, startsAt: night.startsAt.toISOString(), lengthMinutes: night.lengthMinutes } },
      },
    };
  }).catch(liveIndexRace);
}
