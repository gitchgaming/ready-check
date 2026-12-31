import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { featureOn } from "./features.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { AuditEntry, Tx } from "./audit.js";
import { audited, lockGuildShare, NothingToChange, TeamRemoved } from "./teams.js";
import { RAID_INSTANCES, RAID_ORDER, RETIRED_INSTANCES, instanceName, instanceSize, isInstance, raidNames } from "./raidInstances.js";
import { inLockoutOrder, numberLockouts, weeklyNumbers } from "./raidNumbers.js";
import { raidOff } from "./raidState.js";
import type { Raid, RaidNight, TeamNight, TeamRaid } from "./generated/prisma/client.js";

// Piece 4 of the first release: raid nights and raids. A team has weekly
// nights (TeamNight) and weekly raids with a default night (TeamRaid); the
// sync makes the coming weeks' dated nights (RaidNight) and their raids
// (Raid). Officers add one-offs, move a raid to another night in the same
// lockout week, and cancel or restore a night or raid. The contract is
// /mnt/project-files/rework/raid-nights-contract.md. Locks: guild row FOR
// SHARE, then the team FOR SHARE, then night and raid rows FOR UPDATE in
// sorted id order.

/** How many lockout weeks ahead the sync makes nights for. */
export const WEEKS_AHEAD = 4;
/** At most this many weekly nights per team (one a day, and a bit). */
export const WEEKLY_NIGHTS_MAX = 7;
/** A raid title's most characters. */
export const RAID_TITLE_MAX = 40;
/** At most this many raids on one night. */
export const RAIDS_PER_NIGHT_MAX = 12;
/** One-off nights can be added at most this far ahead. */
const ONE_OFF_DAYS_MAX = 120;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : NIL_UUID);

// ---------------------------------------------------------------- refusals

/** Why a night or raid change was refused, worded the same on both doors. */
export const RAID_REFUSALS = [
  "bad_input",
  "not_found",
  "started",
  "night_taken",
  "too_many_nights",
  "too_many_raids",
  "night_cancelled",
  "other_week",
  "same_night",
  "weekly_only_cancel",
  "night_has_raids",
  "team_removed",
  // A move or Add raid that would mix a mandatory night with an off-night one.
  "other_kind",
  // A night moved onto a time another night of the team covers.
  "overlap",
  // Removing a raid that already ran this lockout: it's closed instead.
  "has_result",
  // A result for a night that hasn't started, a cancelled raid, or a raid with no boss count.
  "not_started",
  "raid_cancelled",
  "no_bosses",
  // Bosses down only go up from night to night.
  "fewer_than_before",
  "more_than_after",
  // The lockout is over, so its raids are closed for good.
  "lockout_over",
] as const;
export type RaidRefusal = (typeof RAID_REFUSALS)[number];

export class RaidRefused extends Error {
  constructor(readonly code: RaidRefusal) {
    super(`Refused: ${code}.`);
    this.name = "RaidRefused";
  }
}

export function raidRefusal(err: unknown): RaidRefusal | undefined {
  if (err instanceof RaidRefused) return err.code;
  if (err instanceof TeamRemoved) return "team_removed";
  return undefined;
}

// ---------------------------------------------------------------- time

interface GuildClock {
  timezone: string;
  resetWeekday: number;
  resetHour: number;
  resetMinute: number;
  resetTimezone: string;
}

/** The weekly reset at or before `at`: the start of its lockout week (the guild's reset columns, Tuesday 15:00 UTC by default). */
export function weekStartOf(clock: GuildClock, at: Date): Date {
  const local = DateTime.fromJSDate(at).setZone(clock.resetTimezone);
  let start = local.set({ weekday: clock.resetWeekday as 1, hour: clock.resetHour, minute: clock.resetMinute, second: 0, millisecond: 0 });
  if (start > local) start = start.minus({ weeks: 1 });
  return start.toJSDate();
}

/** A local date (yyyy-MM-dd) at a local time, in the guild's timezone: the moment it starts. */
export function nightStart(timezone: string, date: string, hour: number, minute: number): Date {
  return DateTime.fromISO(date, { zone: timezone }).set({ hour, minute, second: 0, millisecond: 0 }).toJSDate();
}

/** A Postgres date column's value as yyyy-MM-dd (Prisma reads it as UTC midnight). */
const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
const dateValue = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

function cleanTime(hour: unknown, minute: unknown): { hour: number; minute: number } {
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) throw new RaidRefused("bad_input");
  const h = hour as number;
  const m = minute as number;
  if (h < 0 || h > 23 || m < 0 || m > 59) throw new RaidRefused("bad_input");
  return { hour: h, minute: m };
}

/** How long a night runs: 30 to 720 minutes in 15-minute steps (rules team_night_length, raid_night_length). */
export const NIGHT_LENGTH_DEFAULT = 180;
export function cleanLength(raw: unknown): number {
  if (raw === undefined || raw === null) return NIGHT_LENGTH_DEFAULT;
  if (!Number.isInteger(raw) || (raw as number) < 30 || (raw as number) > 720 || (raw as number) % 15 !== 0) throw new RaidRefused("bad_input");
  return raw as number;
}

/** When a night ends. A night past midnight still belongs to its start's day and lockout week. */
export const endsAt = (night: { startsAt: Date; lengthMinutes: number }): Date => new Date(night.startsAt.getTime() + night.lengthMinutes * 60_000);

/** A raid's title: trimmed, inner spaces collapsed, 1 to 40 characters with no control characters; empty or none is null (rule raid_title). */
export function cleanRaidTitle(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new RaidRefused("bad_input");
  const title = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  if (title === "") return null;
  if ([...title].length > RAID_TITLE_MAX || /[\p{Cc}\p{Cf}]/u.test(title)) throw new RaidRefused("bad_input");
  return title;
}

/** A raid from today's list, at its one size: a size, when given, must be that one. */
function cleanRaid(instance: unknown, size: unknown): { instance: string; size: number } {
  if (!isInstance(instance)) throw new RaidRefused("bad_input");
  if (size !== undefined && size !== instanceSize(instance)) throw new RaidRefused("bad_input");
  return { instance, size: instanceSize(instance) };
}

// ---------------------------------------------------------------- locks

export async function lockTeamShare(tx: Tx, teamId: string) {
  const team = await tx.team.findUnique({ where: { id: teamId }, include: { guild: true } });
  if (!team) throw new RaidRefused("not_found");
  await lockGuildShare(tx, team.guildId);
  const rows = await tx.$queryRaw<{ removedAt: Date | null }[]>`SELECT "removedAt" FROM "Team" WHERE "id" = ${teamId}::uuid FOR SHARE`;
  if (rows.length === 0 || rows[0]!.removedAt) throw new TeamRemoved();
  return team;
}

/**
 * The same, for a change that adds, removes or renames raids: only one of
 * those at a time per team, so two officers never give two raids one number.
 */
async function lockTeamForRaids(tx: Tx, teamId: string) {
  const team = await tx.team.findUnique({ where: { id: teamId }, include: { guild: true } });
  if (!team) throw new RaidRefused("not_found");
  await lockGuildShare(tx, team.guildId);
  const rows = await tx.$queryRaw<{ removedAt: Date | null }[]>`SELECT "removedAt" FROM "Team" WHERE "id" = ${teamId}::uuid FOR NO KEY UPDATE`;
  if (rows.length === 0 || rows[0]!.removedAt) throw new TeamRemoved();
  return team;
}

export async function lockNights(tx: Tx, ids: string[]): Promise<void> {
  for (const id of [...new Set(ids)].sort()) await tx.$queryRaw`SELECT "id" FROM "RaidNight" WHERE "id" = ${id}::uuid FOR UPDATE`;
}

export async function lockRaid(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Raid" WHERE "id" = ${id}::uuid FOR UPDATE`;
}

/** Reads a row's team before authorizing, so the guild comes from the record (never the request). */
export async function teamOf(kind: "teamNight" | "teamRaid" | "raidNight" | "raid", id: string): Promise<string> {
  const row =
    kind === "teamNight"
      ? await prisma.teamNight.findUnique({ where: { id }, select: { teamId: true } })
      : kind === "teamRaid"
        ? await prisma.teamRaid.findUnique({ where: { id }, select: { teamId: true } })
        : kind === "raidNight"
          ? await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } })
          : await prisma.raid.findUnique({ where: { id }, select: { teamId: true } });
  if (!row) throw new RaidRefused("not_found");
  return row.teamId;
}

const notStarted = (night: { startsAt: Date }, now: Date) => {
  if (night.startsAt <= now) throw new RaidRefused("started");
};

// ---------------------------------------------------------------- weekly nights and raids

export async function addWeeklyNight(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: unknown; weekday: unknown; hour: unknown; minute: unknown; lengthMinutes?: unknown },
): Promise<TeamNight> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "raid.manage", { teamId });
  if (!Number.isInteger(input.weekday) || (input.weekday as number) < 1 || (input.weekday as number) > 7) throw new RaidRefused("bad_input");
  const weekday = input.weekday as number;
  const { hour, minute } = cleanTime(input.hour, input.minute);
  const lengthMinutes = cleanLength(input.lengthMinutes);
  const night = await audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    const live = await tx.teamNight.findMany({ where: { teamId, removedAt: null } });
    if (live.some((n) => n.weekday === weekday && n.hour === hour && n.minute === minute)) throw new RaidRefused("night_taken");
    if (live.length >= WEEKLY_NIGHTS_MAX) throw new RaidRefused("too_many_nights");
    const row = await tx.teamNight.create({ data: { guildId: team.guildId, teamId, weekday, hour, minute, lengthMinutes } });
    return { result: row, entry: { action: "raid.weeklyNight.add", guildId: team.guildId, teamId, targetIds: [row.id], change: { after: { weekday, hour, minute, lengthMinutes } } } };
  }).catch(liveIndexRace);
  await syncTeam(teamId);
  return night;
}

/** Removes a weekly night, its weekly raids, and the dated nights it made that haven't started. Started ones stay as history. */
export async function removeWeeklyNight(directory: MemberDirectory, actor: Actor, teamNightId: unknown): Promise<{ nights: number }> {
  const id = asUuid(teamNightId);
  const teamId = await teamOf("teamNight", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const weekly = await tx.teamNight.findUniqueOrThrow({ where: { id } });
    if (weekly.removedAt) throw new NothingToChange({ nights: 0 });
    const now = new Date();
    const future = await tx.raidNight.findMany({ where: { teamNightId: id, removedAt: null, startsAt: { gt: now } }, select: { id: true, weekStart: true } });
    await lockNights(tx, future.map((n) => n.id));
    // A raid that already ran this lockout, or moved here from another weekly night, stays, and so does its night.
    const onThem = await tx.raid.findMany({
      where: { raidNightId: { in: future.map((n) => n.id) }, removedAt: null },
      select: { id: true, raidNightId: true, weekly: { select: { teamNightId: true } }, _count: { select: { runs: true } } },
    });
    const stays = onThem.filter((r) => r._count.runs > 0 || (r.weekly !== null && r.weekly.teamNightId !== id));
    const keptNights = new Set(stays.map((r) => r.raidNightId));
    const keptRaids = new Set(stays.map((r) => r.id));
    const ids = future.map((n) => n.id).filter((n) => !keptNights.has(n));
    await tx.raid.updateMany({ where: { id: { in: onThem.map((r) => r.id).filter((r) => !keptRaids.has(r)) } }, data: { removedAt: now, removedReason: "WEEKLY_REMOVED", version: { increment: 1 } } });
    await tx.raidNight.updateMany({ where: { id: { in: ids } }, data: { removedAt: now, removedReason: "WEEKLY_REMOVED", version: { increment: 1 } } });
    const weeklyRaids = await tx.teamRaid.updateMany({ where: { teamNightId: id, removedAt: null }, data: { removedAt: now, version: { increment: 1 } } });
    await tx.teamNight.update({ where: { id }, data: { removedAt: now, version: { increment: 1 } } });
    await numberLockouts(tx, team, future.map((n) => n.weekStart), now);
    return {
      result: { nights: ids.length },
      entry: { action: "raid.weeklyNight.remove", guildId: team.guildId, teamId, targetIds: [id, ...ids], change: { nights: ids.length, weeklyRaids: weeklyRaids.count } },
    };
  });
}

export async function addWeeklyRaid(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamNightId: unknown; instance: unknown; size?: unknown; title?: unknown },
): Promise<TeamRaid> {
  const teamNightId = asUuid(input.teamNightId);
  const teamId = await teamOf("teamNight", teamNightId);
  await authorize(directory, actor, "raid.manage", { teamId });
  const { instance, size } = cleanRaid(input.instance, input.size);
  const title = cleanRaidTitle(input.title);
  const raid = await audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    const weekly = await tx.teamNight.findUniqueOrThrow({ where: { id: teamNightId } });
    if (weekly.removedAt) throw new RaidRefused("not_found");
    if ((await tx.teamRaid.count({ where: { teamNightId, removedAt: null } })) >= RAIDS_PER_NIGHT_MAX) throw new RaidRefused("too_many_raids");
    const row = await tx.teamRaid.create({ data: { guildId: team.guildId, teamId, teamNightId, instance, size, title } });
    return { result: row, entry: { action: "raid.weeklyRaid.add", guildId: team.guildId, teamId, targetIds: [row.id, teamNightId], change: { after: { instance, size } } } };
  });
  await syncTeam(teamId);
  return raid;
}

/** Removes a weekly raid and the raids it made that haven't started. One that already ran this lockout stays. */
export async function removeWeeklyRaid(directory: MemberDirectory, actor: Actor, teamRaidId: unknown): Promise<{ raids: number }> {
  const id = asUuid(teamRaidId);
  const teamId = await teamOf("teamRaid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const weekly = await tx.teamRaid.findUniqueOrThrow({ where: { id } });
    if (weekly.removedAt) throw new NothingToChange({ raids: 0 });
    const now = new Date();
    const future = await tx.raid.findMany({ where: { teamRaidId: id, removedAt: null, runs: { none: {} }, night: { startsAt: { gt: now } } }, select: { id: true, raidNightId: true, weekStart: true } });
    await lockNights(tx, future.map((r) => r.raidNightId));
    await tx.raid.updateMany({ where: { id: { in: future.map((r) => r.id) } }, data: { removedAt: now, removedReason: "WEEKLY_REMOVED", version: { increment: 1 } } });
    await tx.teamRaid.update({ where: { id }, data: { removedAt: now, version: { increment: 1 } } });
    await numberLockouts(tx, team, future.map((r) => r.weekStart), now);
    return {
      result: { raids: future.length },
      entry: { action: "raid.weeklyRaid.remove", guildId: team.guildId, teamId, targetIds: [id, ...future.map((r) => r.id)], change: { raids: future.length } },
    };
  });
}

// ---------------------------------------------------------------- one-offs

export async function addOneOffNight(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: unknown; date: unknown; hour: unknown; minute: unknown },
): Promise<RaidNight> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "raid.manage", { teamId });
  if (typeof input.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !DateTime.fromISO(input.date).isValid) throw new RaidRefused("bad_input");
  const date = input.date;
  const { hour, minute } = cleanTime(input.hour, input.minute);
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    const startsAt = nightStart(team.guild.timezone, date, hour, minute);
    const now = new Date();
    notStarted({ startsAt }, now);
    if (startsAt.getTime() - now.getTime() > ONE_OFF_DAYS_MAX * 86_400_000) throw new RaidRefused("bad_input");
    if (await tx.raidNight.findFirst({ where: { teamId, startsAt, removedAt: null } })) throw new RaidRefused("night_taken");
    const row = await tx.raidNight.create({
      data: { guildId: team.guildId, teamId, date: dateValue(date), startsAt, weekStart: weekStartOf(team.guild, startsAt) },
    });
    return { result: row, entry: { action: "raid.night.add", guildId: team.guildId, teamId, targetIds: [row.id], change: { after: { startsAt: startsAt.toISOString() } } } };
  }).catch(liveIndexRace);
}

/** Removes a one-off night that hasn't started and holds no live raid. A night the sync made is cancelled instead. */
export async function removeOneOffNight(directory: MemberDirectory, actor: Actor, raidNightId: unknown): Promise<void> {
  const id = asUuid(raidNightId);
  const teamId = await teamOf("raidNight", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  await audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    await lockNights(tx, [id]);
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id } });
    if (night.removedAt) throw new NothingToChange(undefined);
    if (night.teamNightId) throw new RaidRefused("weekly_only_cancel");
    notStarted(night, new Date());
    // Removing an off-night raid's night removes its raids with it; a raid night must be emptied first.
    const live = await tx.raid.findMany({ where: { raidNightId: id, removedAt: null }, select: { id: true } });
    if (live.length && night.kind !== "OFF_NIGHT") throw new RaidRefused("night_has_raids");
    if (live.length && (await tx.raidRun.count({ where: { raidId: { in: live.map((r) => r.id) } } })) > 0) throw new RaidRefused("has_result");
    if (live.length) await tx.raid.updateMany({ where: { id: { in: live.map((r) => r.id) } }, data: { removedAt: new Date(), removedReason: "REMOVED", version: { increment: 1 } } });
    await tx.raidNight.update({ where: { id }, data: { removedAt: new Date(), removedReason: "REMOVED", version: { increment: 1 } } });
    if (live.length) await numberLockouts(tx, team, [night.weekStart]);
    return { result: undefined, entry: { action: "raid.night.remove", guildId: team.guildId, teamId, targetIds: [id, ...live.map((r) => r.id)] } };
  });
}

/** A one-off raid on a dated night, weekly or one-off. */
export async function addOneOffRaid(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidNightId: unknown; instance: unknown; size?: unknown },
): Promise<Raid> {
  const raidNightId = asUuid(input.raidNightId);
  const teamId = await teamOf("raidNight", raidNightId);
  await authorize(directory, actor, "raid.manage", { teamId });
  const { instance, size } = cleanRaid(input.instance, input.size);
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    await lockNights(tx, [raidNightId]);
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id: raidNightId } });
    if (night.removedAt) throw new RaidRefused("not_found");
    notStarted(night, new Date());
    if (night.cancelledAt) throw new RaidRefused("night_cancelled");
    if ((await tx.raid.count({ where: { raidNightId, removedAt: null } })) >= RAIDS_PER_NIGHT_MAX) throw new RaidRefused("too_many_raids");
    const row = await tx.raid.create({ data: { guildId: team.guildId, teamId, raidNightId, instance, size, weekStart: night.weekStart } });
    await numberLockouts(tx, team, [night.weekStart]);
    return { result: row, entry: { action: "raid.add", guildId: team.guildId, teamId, targetIds: [row.id, raidNightId], change: { after: { instance, size } } } };
  });
}

/** Removes a one-off raid that hasn't started. A weekly raid is cancelled for its week instead. Can't be restored. */
export async function removeOneOffRaid(directory: MemberDirectory, actor: Actor, raidId: unknown): Promise<void> {
  const id = asUuid(raidId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.removeOneOff", { teamId });
  await audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const peek = await tx.raid.findUniqueOrThrow({ where: { id }, select: { raidNightId: true } });
    await lockNights(tx, [peek.raidNightId]);
    await lockRaid(tx, id);
    const raid = await tx.raid.findUniqueOrThrow({ where: { id }, include: { night: true } });
    if (raid.removedAt) throw new NothingToChange(undefined);
    if (raid.teamRaidId) throw new RaidRefused("weekly_only_cancel");
    notStarted(raid.night, new Date());
    if ((await tx.raidRun.count({ where: { raidId: id } })) > 0) throw new RaidRefused("has_result");
    await tx.raid.update({ where: { id }, data: { removedAt: new Date(), removedReason: "REMOVED", version: { increment: 1 } } });
    await numberLockouts(tx, team, [raid.weekStart]);
    // An off-night raid's night goes with its last raid: an off-night with nothing on it isn't a night.
    const left = raid.night.kind === "OFF_NIGHT" ? await tx.raid.count({ where: { raidNightId: raid.raidNightId, removedAt: null } }) : 1;
    if (left === 0) await tx.raidNight.update({ where: { id: raid.raidNightId }, data: { removedAt: new Date(), removedReason: "REMOVED", version: { increment: 1 } } });
    return { result: undefined, entry: { action: "raid.remove", guildId: team.guildId, teamId, targetIds: [id, raid.raidNightId], ...(left === 0 ? { change: { after: { nightRemoved: true } } } : {}) } };
  });
}

// ---------------------------------------------------------------- move, cancel, restore

/** Moves one week's raid to another night of its team in the same lockout week. Only that week changes. */
export async function moveRaid(directory: MemberDirectory, actor: Actor, input: { raidId: unknown; toNightId: unknown }): Promise<Raid> {
  const id = asUuid(input.raidId);
  const toNightId = asUuid(input.toNightId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    const peek = await tx.raid.findUniqueOrThrow({ where: { id }, select: { raidNightId: true } });
    await lockNights(tx, [peek.raidNightId, toNightId]);
    await lockRaid(tx, id);
    const raid = await tx.raid.findUniqueOrThrow({ where: { id }, include: { night: true } });
    const target = await tx.raidNight.findUnique({ where: { id: toNightId } });
    if (raid.removedAt || !target || target.removedAt || target.teamId !== teamId) throw new RaidRefused("not_found");
    if (target.id === raid.raidNightId) throw new RaidRefused("same_night");
    const now = new Date();
    notStarted(raid.night, now);
    notStarted(target, now);
    if (target.cancelledAt) throw new RaidRefused("night_cancelled");
    // Only mandatory raids move between nights; an off-night raid's night is moved instead.
    if (raid.night.kind !== "MANDATORY" || target.kind !== "MANDATORY") throw new RaidRefused("other_kind");
    if (target.weekStart.getTime() !== raid.weekStart.getTime()) throw new RaidRefused("other_week");
    if ((await tx.raid.count({ where: { raidNightId: target.id, removedAt: null } })) >= RAIDS_PER_NIGHT_MAX) throw new RaidRefused("too_many_raids");
    const moved = await tx.raid.update({ where: { id }, data: { raidNightId: target.id, version: { increment: 1 } } });
    return {
      result: moved,
      entry: { action: "raid.move", guildId: team.guildId, teamId, targetIds: [id, raid.raidNightId, target.id], change: { before: { raidNightId: raid.raidNightId }, after: { raidNightId: target.id } } },
    };
  });
}

async function setNightCancelled(directory: MemberDirectory, actor: Actor, raidNightId: unknown, cancel: boolean): Promise<RaidNight> {
  const id = asUuid(raidNightId);
  const teamId = await teamOf("raidNight", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    await lockNights(tx, [id]);
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id } });
    if (night.removedAt) throw new RaidRefused("not_found");
    notStarted(night, new Date());
    if (Boolean(night.cancelledAt) === cancel) throw new NothingToChange(night);
    const row = await tx.raidNight.update({ where: { id }, data: { cancelledAt: cancel ? new Date() : null, version: { increment: 1 } } });
    const entry: AuditEntry = { action: cancel ? "raid.night.cancel" : "raid.night.restore", guildId: team.guildId, teamId, targetIds: [id] };
    return { result: row, entry };
  });
}

/** Cancels a night: its raids show as cancelled with it, untouched. */
export const cancelNight = (d: MemberDirectory, a: Actor, id: unknown) => setNightCancelled(d, a, id, true);
export const restoreNight = (d: MemberDirectory, a: Actor, id: unknown) => setNightCancelled(d, a, id, false);

async function setRaidCancelled(directory: MemberDirectory, actor: Actor, raidId: unknown, cancel: boolean): Promise<Raid> {
  const id = asUuid(raidId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    const peek = await tx.raid.findUniqueOrThrow({ where: { id }, select: { raidNightId: true } });
    await lockNights(tx, [peek.raidNightId]);
    await lockRaid(tx, id);
    const raid = await tx.raid.findUniqueOrThrow({ where: { id }, include: { night: true } });
    if (raid.removedAt) throw new RaidRefused("not_found");
    notStarted(raid.night, new Date());
    if (Boolean(raid.cancelledAt) === cancel) throw new NothingToChange(raid);
    // It ran earlier this lockout, and cancelling would lock that result: it's closed instead.
    if (cancel && (await tx.raidRun.count({ where: { raidId: id } })) > 0) throw new RaidRefused("has_result");
    const row = await tx.raid.update({ where: { id }, data: { cancelledAt: cancel ? new Date() : null, version: { increment: 1 } } });
    return { result: row, entry: { action: cancel ? "raid.cancel" : "raid.restore", guildId: team.guildId, teamId, targetIds: [id, raid.raidNightId] } };
  });
}

/** Cancels one raid; its night stands. */
export const cancelRaid = (d: MemberDirectory, a: Actor, id: unknown) => setRaidCancelled(d, a, id, true);
export const restoreRaid = (d: MemberDirectory, a: Actor, id: unknown) => setRaidCancelled(d, a, id, false);

/** A live-index race (two officers adding the same night at once): the same answer as core's own check. */
function liveIndexRace(err: unknown): never {
  if (typeof err === "object" && err && "code" in err && (err as { code: string }).code === "P2002") throw new RaidRefused("night_taken");
  throw err;
}

// ---------------------------------------------------------------- reading

export interface WeekRaid {
  id: string;
  instance: string;
  size: number;
  weekly: boolean;
  cancelled: boolean;
  /** Moved here from its weekly night this week. */
  moved: boolean;
}

export interface WeekNight {
  id: string;
  startsAt: Date;
  weekly: boolean;
  cancelled: boolean;
  started: boolean;
  raids: WeekRaid[];
}

export interface Week {
  weekStart: Date;
  nights: WeekNight[];
}

export interface TeamSchedule {
  teamId: string;
  teamName: string;
  timezone: string;
  weeklyNights: (Pick<TeamNight, "id" | "weekday" | "hour" | "minute"> & { raids: Pick<TeamRaid, "id" | "instance" | "size">[] })[];
  weeks: Week[];
}

/** The team's weekly nights and the coming weeks (this lockout week first), each night with its live raids. */
export async function teamSchedule(directory: MemberDirectory, actor: Actor, teamIdRaw: unknown, weeks = WEEKS_AHEAD): Promise<TeamSchedule> {
  const teamId = asUuid(teamIdRaw);
  await authorize(directory, actor, "raid.view", { teamId });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { guild: true } });
  if (team.removedAt) throw new TeamRemoved();
  const now = new Date();
  const from = weekStartOf(team.guild, now);
  const until = DateTime.fromJSDate(from).plus({ weeks }).toJSDate();
  const [weekly, nights] = await Promise.all([
    prisma.teamNight
      .findMany({
        where: { teamId, removedAt: null },
        orderBy: [{ weekday: "asc" }, { hour: "asc" }, { minute: "asc" }],
        include: { raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { createdAt: "asc" }, { id: "asc" }] } },
      })
      .then((w) => inLockoutOrder(w, team.guild.resetWeekday)),
    prisma.raidNight.findMany({
      where: { teamId, removedAt: null, weekStart: { gte: from, lt: until } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      // Biggest raid first, then by instance code, so both doors list them the same way.
      include: { raids: { where: { removedAt: null }, orderBy: RAID_ORDER, include: { weekly: { select: { teamNightId: true } } } } },
    }),
  ]);
  const byWeek = new Map<number, WeekNight[]>();
  for (let i = 0; i < weeks; i++) byWeek.set(DateTime.fromJSDate(from).plus({ weeks: i }).toMillis(), []);
  for (const n of nights) {
    byWeek.get(n.weekStart.getTime())?.push({
      id: n.id,
      startsAt: n.startsAt,
      weekly: n.teamNightId !== null,
      cancelled: n.cancelledAt !== null,
      started: n.startsAt <= now,
      raids: n.raids.map((r) => ({
        id: r.id,
        instance: r.instance,
        size: r.size,
        title: r.title,
        weekly: r.teamRaidId !== null,
        cancelled: raidOff(r, n) || n.cancelledAt !== null,
        moved: r.weekly !== null && r.weekly.teamNightId !== n.teamNightId,
      })),
    });
  }
  return {
    teamId,
    teamName: team.name,
    timezone: team.guild.timezone,
    weeklyNights: weekly.map((w) => ({ id: w.id, weekday: w.weekday, hour: w.hour, minute: w.minute, raids: w.raids.map((r) => ({ id: r.id, instance: r.instance, size: r.size, title: r.title })) })),
    weeks: [...byWeek.entries()].map(([ms, list]) => ({ weekStart: new Date(ms), nights: list })),
  };
}

// ---------------------------------------------------------------- the sync (raid.sync, ported from v0.7.0)

const SYNC: Actor = { kind: "system", job: "raid.sync" };

/**
 * Makes the coming WEEKS_AHEAD lockout weeks' dated nights for every live
 * weekly night of a live team, then each live weekly raid on its night's
 * dates. It never deletes or rewrites anything, and never makes a night or
 * raid twice, even one an officer moved, cancelled or removed: the all-rows
 * unique indexes on (teamNightId, date) and (teamRaidId, weekStart) say
 * what it has made. Daylight saving moves the moment, never the local time.
 * One audit row when it made something. Returns what it made.
 */
export async function syncTeam(teamId: string, now = new Date()): Promise<{ nights: number; raids: number }> {
  return audited(SYNC, async (tx) => {
    const team = await tx.team.findUnique({ where: { id: teamId }, include: { guild: true } });
    if (!team) throw new NothingToChange({ nights: 0, raids: 0 });
    await lockGuildShare(tx, team.guildId);
    const live = await tx.$queryRaw<{ removedAt: Date | null }[]>`SELECT "removedAt" FROM "Team" WHERE "id" = ${teamId}::uuid FOR NO KEY UPDATE`;
    if (live.length === 0 || live[0]!.removedAt) throw new NothingToChange({ nights: 0, raids: 0 });
    const { guild } = team;
    const until = DateTime.fromJSDate(weekStartOf(guild, now)).plus({ weeks: WEEKS_AHEAD }).toJSDate();
    const weekly = await tx.teamNight.findMany({ where: { teamId, removedAt: null }, include: { raids: { where: { removedAt: null } } } });

    const wanted: { teamNightId: string; date: string; startsAt: Date; lengthMinutes: number }[] = [];
    const today = DateTime.fromJSDate(now).setZone(guild.timezone).startOf("day");
    for (const w of weekly) {
      for (let day = today; ; day = day.plus({ days: 1 })) {
        if (day.weekday !== w.weekday) continue;
        const date = day.toISODate()!;
        const startsAt = nightStart(guild.timezone, date, w.hour, w.minute);
        if (startsAt >= until) break;
        if (startsAt > now) wanted.push({ teamNightId: w.id, date, startsAt, lengthMinutes: w.lengthMinutes });
      }
    }
    const made = await tx.raidNight.createMany({
      data: wanted.map((n) => ({
        guildId: team.guildId,
        teamId,
        teamNightId: n.teamNightId,
        date: dateValue(n.date),
        startsAt: n.startsAt,
        lengthMinutes: n.lengthMinutes,
        weekStart: weekStartOf(guild, n.startsAt),
      })),
      skipDuplicates: true,
    });

    const nights = await tx.raidNight.findMany({
      where: { teamId, removedAt: null, startsAt: { gt: now, lt: until }, teamNightId: { in: weekly.map((w) => w.id) } },
      select: { id: true, teamNightId: true, weekStart: true },
    });
    const raids = await tx.raid.createMany({
      data: nights.flatMap((n) =>
        weekly
          .find((w) => w.id === n.teamNightId)!
          .raids.map((r) => ({ guildId: team.guildId, teamId, raidNightId: n.id, teamRaidId: r.id, instance: r.instance, size: r.size, title: r.title, weekStart: n.weekStart })),
      ),
      skipDuplicates: true,
    });
    if (made.count === 0 && raids.count === 0) throw new NothingToChange({ nights: 0, raids: 0 });
    if (raids.count) await numberLockouts(tx, team, nights.map((n) => n.weekStart), now);
    return {
      result: { nights: made.count, raids: raids.count },
      entry: { action: "raid.sync", guildId: team.guildId, teamId, targetIds: [teamId], change: { nights: made.count, raids: raids.count } },
    };
  });
}

/** Syncs every live team. A team that fails only logs, so one bad team never stops the rest. */
export async function syncAll(now = new Date()): Promise<{ nights: number; raids: number }> {
  const teams = await prisma.team.findMany({ where: { removedAt: null, weeklyNights: { some: { removedAt: null } } }, select: { id: true } });
  const total = { nights: 0, raids: 0 };
  for (const t of teams) {
    try {
      const made = await syncTeam(t.id, now);
      total.nights += made.nights;
      total.raids += made.raids;
    } catch (err) {
      console.error(`Raid sync failed for team ${t.id}:`, err);
    }
  }
  return total;
}

export { isoDate };

// ---------------------------------------------------------------- the schedule post (piece 5)

/** The longest a night runs: the post looks this far back for nights still running. */
const LONGEST_NIGHT_MS = 720 * 60_000;
/** How many nights Coming Up lists after Next Up. */
export const COMING_UP_MAX = 6;
/** The Discord post's Coming up: raid nights after Next up. */
export const POST_RAID_NIGHTS_MAX = 4;
/** The Discord post's off-night raids after Next up. */
export const POST_OFF_NIGHTS_MAX = 2;

export interface PostNight {
  id: string;
  startsAt: Date;
  /** When it ends: a night stays Next Up until then, so tonight's raid shows while it runs. */
  endsAt: Date;
  weekly: boolean;
  kind: "MANDATORY" | "OFF_NIGHT";
  /** Where an officer first moved it from (a raid night's post says "Moved from" its weekday). */
  movedFrom: Date | null;
  cancelled: boolean;
  raids: { instance: string; size: number; title: string | null; number: number | null; cancelled: boolean }[];
  /** Raiders and Trials (counted as in the state's totals) who called out of this night. */
  raidersOut: number;
  trialsOut: number;
  /** Who signed up for an off-night raid (counted as in the state's totals). */
  signedUp: number;
  /** The places that called out (counted ones), for the post's Called out list. */
  outIds: string[];
}

export interface SchedulePostState {
  teamId: string;
  teamName: string;
  guildId: string;
  guildName: string;
  timezone: string;
  serverId: string;
  channelId: string | null;
  messageId: string | null;
  /** The team's Raiders and Trials (nobody has called out yet: call-outs come in piece 6). */
  raiders: number;
  trials: number;
  next: PostNight | undefined;
  coming: PostNight[];
  /** The Discord post's Coming up: the raid nights after Next up (POST_RAID_NIGHTS_MAX). */
  raidNights: PostNight[];
  /** The Discord post's off-night raids after Next up (POST_OFF_NIGHTS_MAX). */
  offNights: PostNight[];
  /** Whether this guild's raiders can sign in to the site (the deployment's switch and the guild's own setting), so the post links there. */
  raidersSignIn: boolean;
}

/**
 * A team's schedule post as it stands now, for the bot to draw (system job
 * schedule.post: it reads one team, never people's names). Undefined for a
 * team that's gone or removed. Raiders and Trials count only live, approved,
 * unforgotten people with an active place.
 */
export async function schedulePostState(teamId: string, now = new Date()): Promise<SchedulePostState | undefined> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, include: { guild: { select: { name: true, serverId: true, timezone: true, raidersSignIn: true } } } });
  if (!team || team.removedAt) return undefined;
  const placed = await prisma.teamMember.findMany({
    where: { teamId, endedAt: null, type: { in: ["RAIDER", "TRIAL"] }, person: { forgottenAt: null, guildMembers: { some: { guildId: team.guildId, status: "APPROVED" } } } },
    select: { id: true, type: true },
  });
  const typeOf = new Map(placed.map((p) => [p.id, p.type]));
  const count = (t: string) => placed.filter((p) => p.type === t).length;
  const nights = await prisma.raidNight.findMany({
    where: { teamId, removedAt: null, startsAt: { gt: new Date(now.getTime() - LONGEST_NIGHT_MS) } },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    take: 60,
    include: {
      raids: { where: { removedAt: null }, orderBy: RAID_ORDER },
      callOuts: { where: { endedAt: null }, select: { teamMemberId: true } },
      signUps: { where: { endedAt: null }, select: { teamMemberId: true } },
    },
  });
  const outOf = (n: (typeof nights)[number], t: string) => n.callOuts.filter((c) => typeOf.get(c.teamMemberId) === t).length;
  const shaped: PostNight[] = nights
    .filter((n) => endsAt(n) > now)
    .map((n) => ({
      id: n.id,
      startsAt: n.startsAt,
      endsAt: endsAt(n),
      weekly: n.teamNightId !== null,
      kind: n.kind,
      movedFrom: n.movedFrom,
      cancelled: n.cancelledAt !== null,
      raids: n.raids.map((r) => ({ instance: r.instance, size: r.size, title: r.title, number: r.number, cancelled: raidOff(r, n) })),
      raidersOut: outOf(n, "RAIDER"),
      trialsOut: outOf(n, "TRIAL"),
      signedUp: n.signUps.filter((u) => typeOf.has(u.teamMemberId)).length,
      outIds: n.callOuts.map((c) => c.teamMemberId).filter((id) => typeOf.has(id)),
    }));
  const later = shaped.slice(1);
  return {
    teamId,
    teamName: team.name,
    guildId: team.guildId,
    guildName: team.guild.name,
    timezone: team.guild.timezone,
    serverId: team.guild.serverId,
    channelId: team.channelId,
    messageId: team.messageId,
    raiders: count("RAIDER"),
    trials: count("TRIAL"),
    next: shaped[0],
    coming: later.slice(0, COMING_UP_MAX),
    raidNights: later.filter((n) => n.kind === "MANDATORY").slice(0, POST_RAID_NIGHTS_MAX),
    offNights: later.filter((n) => n.kind === "OFF_NIGHT").slice(0, POST_OFF_NIGHTS_MAX),
    raidersSignIn: featureOn("raidersOnSite") && team.guild.raidersSignIn,
  };
}

/** Whether a night expects anyone: it isn't cancelled and holds a raid that isn't. A night with no raids expects nobody. */
export const nightExpectsPeople = (n: PostNight): boolean => !n.cancelled && n.raids.some((r) => !r.cancelled);

/** Teams with a schedule post, for the bot's redraws (a removed one's post is redrawn once to say so, then forgotten). */
export async function postedTeams(guildId?: string): Promise<string[]> {
  const teams = await prisma.team.findMany({ where: { messageId: { not: null }, ...(guildId ? { guildId } : {}) }, select: { id: true } });
  return teams.map((t) => t.id);
}

/**
 * Records where a team's schedule post now is, for an officer who posted it
 * by hand (raid.manage; /raidlead team post did, and only tests do now).
 * Returns the old post's place, which the bot deletes.
 */
export async function recordSchedulePost(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: unknown; channelId: string; messageId: string },
): Promise<{ channelId: string | null; messageId: string | null }> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    const old = { channelId: team.channelId, messageId: team.messageId };
    await tx.team.update({ where: { id: teamId }, data: { channelId: input.channelId, messageId: input.messageId } });
    return { result: old, entry: { action: "team.post", guildId: team.guildId, teamId, targetIds: [teamId] } };
  });
}

/** Forgets a post that's gone from Discord (deleted by hand). Only if it's still that message. */
export async function forgetSchedulePost(teamId: string, messageId: string): Promise<void> {
  // The channel stays chosen, so the bot posts it again (lib/discordPosts.ts).
  await prisma.team.updateMany({ where: { id: teamId, messageId }, data: { messageId: null, postedAt: null } });
}

/** Where a removed team's schedule post is, so the bot can say so once; undefined for a live team or one with no post. */
export async function removedTeamPost(teamId: string): Promise<{ channelId: string; messageId: string; serverId: string; teamName: string } | undefined> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, include: { guild: { select: { serverId: true } } } });
  if (!team?.removedAt || !team.channelId || !team.messageId) return undefined;
  return { channelId: team.channelId, messageId: team.messageId, serverId: team.guild.serverId, teamName: team.name };
}

// ---------------------------------------------------------------- a guild's timezone changes

/** Why a new guild timezone can't move the coming nights: the first night that couldn't move. */
export class NightsWontMove extends Error {
  constructor(
    readonly why: "clash" | "other_week" | "past",
    readonly teamName: string,
    /** The night's date, yyyy-MM-dd, in the guild's calendar. */
    readonly date: string,
  ) {
    super(`A night of ${teamName} on ${date} can't move to the new timezone (${why}).`);
    this.name = "NightsWontMove";
  }
}

/**
 * Inside updateGuildBasics' transaction, after the guild row is locked: moves
 * every coming night (not started, not removed) so it keeps its local date
 * and time in the new timezone. A weekly night keeps its weekly time; a
 * one-off keeps the local time it had in the old one. Refused, moving
 * nothing, if a night would land on another of its team's nights, leave its
 * lockout week (its raids belong to that week), or start in the past.
 * Started nights stay where they were, as history. Returns how many moved.
 */
export async function retimeNightsInTx(tx: Tx, guildId: string, oldTz: string, newTz: string, now = new Date()): Promise<number> {
  const guild = await tx.guild.findUniqueOrThrow({ where: { id: guildId } });
  const coming = await tx.raidNight.findMany({
    // A night an officer moved by hand keeps its moment.
    where: { guildId, removedAt: null, startsAt: { gt: now }, editedAt: null },
    include: { weekly: true, team: { select: { name: true, removedAt: true } } },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  if (coming.length === 0) return 0;
  await lockNights(tx, coming.map((n) => n.id));
  const moves = coming.map((n) => {
    const date = isoDate(n.date);
    const was = DateTime.fromJSDate(n.startsAt).setZone(oldTz);
    const hour = n.weekly ? n.weekly.hour : was.hour;
    const minute = n.weekly ? n.weekly.minute : was.minute;
    const startsAt = nightStart(newTz, date, hour, minute);
    return { night: n, date, startsAt };
  });
  for (const m of moves) {
    if (m.startsAt <= now) throw new NightsWontMove("past", m.night.team.name, m.date);
    if (weekStartOf(guild, m.startsAt).getTime() !== m.night.weekStart.getTime()) throw new NightsWontMove("other_week", m.night.team.name, m.date);
  }
  // Two nights of a team at one moment: the moved ones against each other and against the started ones that stay.
  const staying = await tx.raidNight.findMany({
    where: { guildId, removedAt: null, OR: [{ startsAt: { lte: now } }, { editedAt: { not: null } }] },
    select: { teamId: true, startsAt: true },
  });
  const taken = new Set(staying.map((n) => `${n.teamId}|${n.startsAt.getTime()}`));
  for (const m of moves) {
    const key = `${m.night.teamId}|${m.startsAt.getTime()}`;
    if (taken.has(key)) throw new NightsWontMove("clash", m.night.team.name, m.date);
    taken.add(key);
  }
  const changed = moves.filter((m) => m.startsAt.getTime() !== m.night.startsAt.getTime());
  // Out of the way first (a year on), so two nights swapping times never meet in the live index.
  for (const m of changed) await tx.raidNight.update({ where: { id: m.night.id }, data: { startsAt: new Date(m.night.startsAt.getTime() + 366 * 86_400_000) } });
  for (const m of changed) await tx.raidNight.update({ where: { id: m.night.id }, data: { startsAt: m.startsAt, version: { increment: 1 } } });
  return changed.length;
}

/**
 * A boot note for raids stored with a code no longer offered (Vanilla's, from
 * before the list followed WoW Forever): live raids by name, or null when none.
 * They keep working; only adding more is refused.
 */
export async function retiredRaidsLine(): Promise<string | null> {
  const offered = Object.keys(RAID_INSTANCES);
  const [weekly, dated] = await Promise.all([
    prisma.teamRaid.groupBy({ by: ["instance"], where: { removedAt: null, instance: { notIn: offered } }, _count: { _all: true } }),
    prisma.raid.groupBy({ by: ["instance"], where: { removedAt: null, instance: { notIn: offered } }, _count: { _all: true } }),
  ]);
  if (weekly.length + dated.length === 0) return null;
  const list = (rows: { instance: string; _count: { _all: number } }[]) =>
    rows.map((r) => `${RETIRED_INSTANCES[r.instance] ?? r.instance} ×${r._count._all}`).join(", ") || "none";
  return `Raids with a retired instance, kept as they are: weekly ${list(weekly)}; dated ${list(dated)}.`;
}

/**
 * Renames a weekly raid (null clears it), and the raids it made that haven't
 * started, so the coming weeks show the new name; started ones keep theirs.
 */
export async function setWeeklyRaidTitle(directory: MemberDirectory, actor: Actor, input: { teamRaidId: unknown; title: unknown }): Promise<TeamRaid> {
  const id = asUuid(input.teamRaidId);
  const teamId = await teamOf("teamRaid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  const title = cleanRaidTitle(input.title);
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const weekly = await tx.teamRaid.findUniqueOrThrow({ where: { id } });
    if (weekly.removedAt) throw new RaidRefused("not_found");
    if (weekly.title === title) throw new NothingToChange(weekly);
    const now = new Date();
    const future = await tx.raid.findMany({ where: { teamRaidId: id, removedAt: null, night: { startsAt: { gt: now } } }, select: { id: true, raidNightId: true, weekStart: true } });
    await lockNights(tx, future.map((r) => r.raidNightId));
    await tx.raid.updateMany({ where: { id: { in: future.map((r) => r.id) } }, data: { title, version: { increment: 1 } } });
    const row = await tx.teamRaid.update({ where: { id }, data: { title, version: { increment: 1 } } });
    await numberLockouts(tx, team, future.map((r) => r.weekStart), now);
    // The title is free text, so the audit row says only whether there is one.
    return { result: row, entry: { action: "raid.weeklyRaid.title", guildId: team.guildId, teamId, targetIds: [id, ...future.map((r) => r.id)], change: { titled: title !== null } } };
  });
}

export { inLockoutOrder };

/** A team's weekly nights with their raids, for the setup page: live ones, in lockout order. */
export async function weeklyNights(directory: MemberDirectory, actor: Actor, teamIdRaw: unknown) {
  const teamId = asUuid(teamIdRaw);
  await authorize(directory, actor, "raid.view", { teamId });
  const team = await prisma.team.findUnique({ where: { id: teamId }, include: { guild: { select: { timezone: true, resetWeekday: true } } } });
  if (!team || team.removedAt) throw new RaidRefused("team_removed");
  const nights = inLockoutOrder(
    await prisma.teamNight.findMany({
      where: { teamId, removedAt: null },
      orderBy: [{ weekday: "asc" }, { hour: "asc" }, { minute: "asc" }],
      include: { raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { createdAt: "asc" }, { id: "asc" }] } },
    }),
    team.guild.resetWeekday,
  );
  const numbers = weeklyNumbers(nights);
  return {
    teamId,
    timezone: team.guild.timezone,
    resetWeekday: team.guild.resetWeekday,
    nights: nights.map((n) => ({
      id: n.id,
      weekday: n.weekday,
      hour: n.hour,
      minute: n.minute,
      lengthMinutes: n.lengthMinutes,
      raids: raidNames(n.raids.map((r) => ({ ...r, number: numbers.get(r.id) ?? null }))).map(({ raid, name }) => ({ id: raid.id, instance: raid.instance, kind: instanceName(raid.instance), size: raid.size, title: raid.title, name })),
    })),
  };
}

// ---------------------------------------------------------------- kinds, length and moving by hand

const KINDS = ["MANDATORY", "OFF_NIGHT"] as const;
export type NightKindName = (typeof KINDS)[number];

function cleanDate(raw: unknown): string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || !DateTime.fromISO(raw).isValid) throw new RaidRefused("bad_input");
  return raw;
}

/** Another live night of the team whose time overlaps [start, start + length), other than `except`. */
async function overlapping(tx: Tx, teamId: string, start: Date, lengthMinutes: number, except: string[] = []): Promise<boolean> {
  const end = new Date(start.getTime() + lengthMinutes * 60_000);
  const near = await tx.raidNight.findMany({
    where: { teamId, removedAt: null, id: { notIn: except.length ? except : [NIL_UUID] }, startsAt: { lt: end, gt: new Date(start.getTime() - 720 * 60_000) } },
    select: { startsAt: true, lengthMinutes: true },
  });
  return near.some((n) => endsAt(n) > start);
}

/**
 * Changes a weekly night's time or length. Its coming dated nights follow,
 * except one an officer moved by hand or one that has started; each keeps
 * its date and lockout week, and none may overlap another night.
 */
export async function updateWeeklyNight(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamNightId: unknown; hour?: unknown; minute?: unknown; lengthMinutes?: unknown },
): Promise<TeamNight> {
  const id = asUuid(input.teamNightId);
  const teamId = await teamOf("teamNight", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    await tx.$queryRaw`SELECT "id" FROM "TeamNight" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const weekly = await tx.teamNight.findUniqueOrThrow({ where: { id } });
    if (weekly.removedAt) throw new RaidRefused("not_found");
    const { hour, minute } = cleanTime(input.hour ?? weekly.hour, input.minute ?? weekly.minute);
    const lengthMinutes = input.lengthMinutes === undefined ? weekly.lengthMinutes : cleanLength(input.lengthMinutes);
    if (hour === weekly.hour && minute === weekly.minute && lengthMinutes === weekly.lengthMinutes) throw new NothingToChange(weekly);
    if (await tx.teamNight.findFirst({ where: { teamId, removedAt: null, weekday: weekly.weekday, hour, minute, id: { not: id } } })) throw new RaidRefused("night_taken");
    const now = new Date();
    const coming = await tx.raidNight.findMany({ where: { teamNightId: id, removedAt: null, editedAt: null, startsAt: { gt: now } } });
    await lockNights(tx, coming.map((n) => n.id));
    const moves = coming.map((n) => ({ night: n, startsAt: nightStart(team.guild.timezone, isoDate(n.date), hour, minute) }));
    for (const m of moves) {
      if (m.startsAt <= now) throw new RaidRefused("started");
      if (weekStartOf(team.guild, m.startsAt).getTime() !== m.night.weekStart.getTime()) throw new RaidRefused("other_week");
      if (await overlapping(tx, teamId, m.startsAt, lengthMinutes, coming.map((c) => c.id))) throw new RaidRefused("overlap");
    }
    for (const m of moves) await tx.raidNight.update({ where: { id: m.night.id }, data: { startsAt: new Date(m.night.startsAt.getTime() + 366 * 86_400_000) } });
    for (const m of moves) await tx.raidNight.update({ where: { id: m.night.id }, data: { startsAt: m.startsAt, lengthMinutes, version: { increment: 1 } } });
    const saved = await tx.teamNight.update({ where: { id }, data: { hour, minute, lengthMinutes, version: { increment: 1 } } });
    return {
      result: saved,
      entry: {
        action: "raid.weeklyNight.update",
        guildId: team.guildId,
        teamId,
        targetIds: [id],
        change: { before: { hour: weekly.hour, minute: weekly.minute, lengthMinutes: weekly.lengthMinutes }, after: { hour, minute, lengthMinutes } },
      },
    };
  }).catch(liveIndexRace);
}

/**
 * The Schedule page's Add raid: a raid of either kind at a date and time.
 * It joins the team's live night of that kind at that moment, or makes the
 * night (with its length). A mandatory one counts for attendance; an
 * off-night one is opt-in. The other kind at that moment is refused.
 */
export async function addRaid(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: unknown; kind: unknown; date: unknown; hour: unknown; minute: unknown; lengthMinutes?: unknown; instance: unknown; title?: unknown },
): Promise<{ raid: Raid; night: RaidNight; newNight: boolean }> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "raid.manage", { teamId });
  if (!(KINDS as readonly unknown[]).includes(input.kind)) throw new RaidRefused("bad_input");
  const kind = input.kind as NightKindName;
  const date = cleanDate(input.date);
  const { hour, minute } = cleanTime(input.hour, input.minute);
  const lengthMinutes = cleanLength(input.lengthMinutes);
  const { instance, size } = cleanRaid(input.instance, undefined);
  const title = cleanRaidTitle(input.title);
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    const startsAt = nightStart(team.guild.timezone, date, hour, minute);
    const now = new Date();
    notStarted({ startsAt }, now);
    if (startsAt.getTime() - now.getTime() > ONE_OFF_DAYS_MAX * 86_400_000) throw new RaidRefused("bad_input");
    let night = await tx.raidNight.findFirst({ where: { teamId, startsAt, removedAt: null } });
    const newNight = !night;
    if (night) {
      await lockNights(tx, [night.id]);
      if (night.kind !== kind) throw new RaidRefused("other_kind");
      if (night.cancelledAt) throw new RaidRefused("night_cancelled");
      if ((await tx.raid.count({ where: { raidNightId: night.id, removedAt: null } })) >= RAIDS_PER_NIGHT_MAX) throw new RaidRefused("too_many_raids");
    } else {
      if (await overlapping(tx, teamId, startsAt, lengthMinutes)) throw new RaidRefused("overlap");
      night = await tx.raidNight.create({
        data: { guildId: team.guildId, teamId, kind, lengthMinutes, date: dateValue(date), startsAt, weekStart: weekStartOf(team.guild, startsAt) },
      });
    }
    const raid = await tx.raid.create({ data: { guildId: team.guildId, teamId, raidNightId: night.id, instance, size, title, weekStart: night.weekStart } });
    await numberLockouts(tx, team, [night.weekStart], now);
    return {
      result: { raid, night, newNight },
      entry: {
        action: "raid.add",
        guildId: team.guildId,
        teamId,
        targetIds: [raid.id, night.id],
        change: { after: { instance, size, kind, newNight, titled: title !== null, ...(newNight ? { startsAt: startsAt.toISOString(), lengthMinutes } : {}) } },
      },
    };
  }).catch(liveIndexRace);
}

/**
 * Moves a dated night to a new moment in its own lockout week, keeping its
 * raids, call-outs and sign-ups (they hang off the night) and its length.
 * The weekly night isn't touched; the night is marked as moved by hand, so
 * the sync and a timezone change leave it alone, and movedFrom keeps where
 * it first was. An off-night raid's sign-ups are told the new time.
 */
export async function moveNight(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidNightId: unknown; date: unknown; hour: unknown; minute: unknown; lengthMinutes?: unknown },
): Promise<RaidNight> {
  const id = asUuid(input.raidNightId);
  const teamId = await teamOf("raidNight", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  const date = cleanDate(input.date);
  const { hour, minute } = cleanTime(input.hour, input.minute);
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    await lockNights(tx, [id]);
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id } });
    if (night.removedAt) throw new RaidRefused("not_found");
    const now = new Date();
    notStarted(night, now);
    const startsAt = nightStart(team.guild.timezone, date, hour, minute);
    const lengthMinutes = input.lengthMinutes === undefined ? night.lengthMinutes : cleanLength(input.lengthMinutes);
    const sameTime = startsAt.getTime() === night.startsAt.getTime();
    if (sameTime && lengthMinutes === night.lengthMinutes) throw new NothingToChange(night);
    notStarted({ startsAt }, now);
    // A raid night stays in its lockout week; an off-night raid may move to any coming day (its raids follow it to that week).
    const weekStart = weekStartOf(team.guild, startsAt);
    if (night.kind === "MANDATORY" && weekStart.getTime() !== night.weekStart.getTime()) throw new RaidRefused("other_week");
    if (startsAt.getTime() - now.getTime() > ONE_OFF_DAYS_MAX * 86_400_000) throw new RaidRefused("bad_input");
    if (await overlapping(tx, teamId, startsAt, lengthMinutes, [id])) throw new RaidRefused("overlap");
    // The raids' weekStart follows the night's through their foreign key (ON UPDATE CASCADE).
    const moved = await tx.raidNight.update({
      where: { id },
      // A weekly night keeps its date (the week's occurrence, unique per weekly night), so the sync never remakes it.
      data: {
        startsAt,
        lengthMinutes,
        weekStart,
        ...(night.teamNightId ? {} : { date: dateValue(date) }),
        editedAt: now,
        ...(sameTime ? {} : { movedFrom: night.movedFrom ?? night.startsAt }),
        version: { increment: 1 },
      },
    });
    if (weekStart.getTime() !== night.weekStart.getTime()) {
      // Its raids joined another lockout: they take that one's next numbers.
      await tx.raid.updateMany({ where: { raidNightId: id }, data: { number: null } });
      await numberLockouts(tx, team, [night.weekStart, weekStart], now);
    }
    // Only a new time is news: a length change alone tells nobody.
    const signedUp = night.kind === "OFF_NIGHT" ? await tx.signUp.findMany({ where: { raidNightId: id, endedAt: null }, select: { personId: true } }) : [];
    return {
      result: moved,
      entry: {
        action: "raid.night.move",
        guildId: team.guildId,
        teamId,
        targetIds: [id],
        change: {
          before: { startsAt: night.startsAt.toISOString(), ...(lengthMinutes !== night.lengthMinutes ? { lengthMinutes: night.lengthMinutes } : {}) },
          after: { startsAt: startsAt.toISOString(), ...(lengthMinutes !== night.lengthMinutes ? { lengthMinutes } : {}) },
        },
        ...(signedUp.length && !sameTime ? { notify: signedUp.map((s) => ({ personId: s.personId })) } : {}),
      },
    };
  }).catch(liveIndexRace);
}

/**
 * Moves one week's mandatory raid to a day of its lockout week: it joins
 * that day's mandatory night, or a night is made that day at the raid's
 * current time and length, in the same transaction. Only that week
 * changes; Undo is the move back (moveRaid to the night it left).
 */
export async function moveRaidToDay(directory: MemberDirectory, actor: Actor, input: { raidId: unknown; date: unknown }): Promise<Raid> {
  const id = asUuid(input.raidId);
  const teamId = await teamOf("raid", id);
  await authorize(directory, actor, "raid.manage", { teamId });
  const date = cleanDate(input.date);
  const guild = await prisma.guild.findFirstOrThrow({ where: { teams: { some: { id: teamId } } }, select: { timezone: true } });
  const dayStart = nightStart(guild.timezone, date, 0, 0);
  const dayEnd = nightStart(guild.timezone, DateTime.fromISO(date).plus({ days: 1 }).toISODate()!, 0, 0);
  // That day's night, by when it starts (a weekly night moved there keeps its own date).
  const existing = await prisma.raidNight.findFirst({ where: { teamId, removedAt: null, startsAt: { gte: dayStart, lt: dayEnd } }, orderBy: { startsAt: "asc" } });
  if (existing) {
    if (existing.kind !== "MANDATORY") throw new RaidRefused("other_kind");
    return moveRaid(directory, actor, { raidId: id, toNightId: existing.id });
  }
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    const peek = await tx.raid.findUniqueOrThrow({ where: { id }, select: { raidNightId: true } });
    await lockNights(tx, [peek.raidNightId]);
    await lockRaid(tx, id);
    const raid = await tx.raid.findUniqueOrThrow({ where: { id }, include: { night: true } });
    if (raid.removedAt) throw new RaidRefused("not_found");
    if (raid.night.kind !== "MANDATORY") throw new RaidRefused("other_kind");
    const now = new Date();
    notStarted(raid.night, now);
    const was = DateTime.fromJSDate(raid.night.startsAt).setZone(team.guild.timezone);
    const startsAt = nightStart(team.guild.timezone, date, was.hour, was.minute);
    notStarted({ startsAt }, now);
    if (weekStartOf(team.guild, startsAt).getTime() !== raid.weekStart.getTime()) throw new RaidRefused("other_week");
    // A night made that day since the look above (or one moved there) wins the unique key: the caller tries again.
    if (await overlapping(tx, teamId, startsAt, raid.night.lengthMinutes)) throw new RaidRefused("overlap");
    const made = await tx.raidNight.create({
      data: { guildId: team.guildId, teamId, kind: "MANDATORY", lengthMinutes: raid.night.lengthMinutes, date: dateValue(date), startsAt, weekStart: raid.weekStart },
    });
    const moved = await tx.raid.update({ where: { id }, data: { raidNightId: made.id, version: { increment: 1 } } });
    return {
      result: moved,
      entry: {
        action: "raid.move",
        guildId: team.guildId,
        teamId,
        targetIds: [id, raid.raidNightId, made.id],
        change: { before: { raidNightId: raid.raidNightId }, after: { raidNightId: made.id, newNight: true, startsAt: startsAt.toISOString() } },
      },
    };
  }).catch(liveIndexRace);
}
