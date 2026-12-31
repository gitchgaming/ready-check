import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { authorize, checkAccess, actingPerson, mappedLevels, type Actor, type MemberDirectory } from "./accessControl.js";
import { TeamRemoved } from "./teams.js";
import { countedPlaces, NightNotFound, type RosterPerson } from "./nightRoster.js";
import { endsAt, inLockoutOrder, weekStartOf, WEEKS_AHEAD } from "./raidNights.js";
import { marksOf } from "./nightMarks.js";
import { weeklyNumbers } from "./raidNumbers.js";
import { raidOff } from "./raidState.js";
import { INSTANCE_CODES, RAID_INSTANCES, RAID_ORDER, instanceName, raidNames } from "./raidInstances.js";
import type { NightKind, SpecRole } from "./generated/prisma/client.js";

// The site's Schedule and Night pages (night.view: the team's own people
// and officers). Both read everything a page shows in one answer, with the
// counts worked out here so every number agrees with the rest of the page.
// Names are roster mains' only; nothing officers-only is here.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000");

export interface PageRaid {
  id: string;
  instance: string;
  /** The raid's own name ("Barrow Deeps 1" when the lockout has more than one untitled one). */
  name: string;
  kind: string;
  size: number;
  title: string | null;
  weekly: boolean;
  cancelled: boolean;
}

export interface PageNight {
  id: string;
  kind: NightKind;
  startsAt: Date;
  endsAt: Date;
  lengthMinutes: number;
  /** Where an officer first moved it from. */
  movedFrom: Date | null;
  weekly: boolean;
  cancelled: boolean;
  started: boolean;
  raids: PageRaid[];
  /** Raid nights: who's in and out. Off-night raids: who signed up. */
  counts: { in: number; out: number; signedUp: number };
  /** The viewer's own state, when they're a Raider or Trial on the team. */
  mine: { out: boolean; signedUp: boolean } | null;
}

export interface ScheduleWeek {
  weekStart: Date;
  nights: PageNight[];
}

export interface SchedulePage {
  teamId: string;
  teamName: string;
  timezone: string;
  /** The lockout reset, as the guild sets it. */
  reset: { weekday: number; hour: number; minute: number; timezone: string };
  can: { manage: boolean; removeOffNight: boolean };
  onTeam: boolean;
  instances: { code: string; name: string; size: number }[];
  weekly: { id: string; weekday: number; hour: number; minute: number; lengthMinutes: number; raids: PageRaid[] }[];
  weeks: ScheduleWeek[];
}

const INSTANCES = INSTANCE_CODES.map((code) => ({ code, name: RAID_INSTANCES[code].name, size: RAID_INSTANCES[code].size })).sort((a, b) => a.size - b.size);

type RaidRow = { id: string; instance: string; size: number; title: string | null; number: number | null; teamRaidId: string | null; cancelledAt: Date | null; closedAt: Date | null; satOutNightId: string | null };

export function shapeRaids(raids: RaidRow[], night: { id: string; startsAt: Date; cancelledAt: Date | null } | null): PageRaid[] {
  return raidNames(raids).map(({ raid: r, name }) => ({
    id: r.id,
    instance: r.instance,
    name,
    kind: instanceName(r.instance),
    size: r.size,
    title: r.title,
    weekly: r.teamRaidId !== null,
    cancelled: night !== null && (night.cancelledAt !== null || raidOff(r, night)),
  }));
}

/** A dated night as the pages draw it, with someone's own state when placeId is theirs. */
export type NightRow = {
  id: string;
  kind: NightKind;
  startsAt: Date;
  lengthMinutes: number;
  movedFrom: Date | null;
  teamNightId: string | null;
  cancelledAt: Date | null;
  raids: RaidRow[];
  callOuts: { teamMemberId: string }[];
  signUps: { teamMemberId: string }[];
};

/** The include that reads a NightRow's raids, call-outs and sign-ups. */
export const NIGHT_INCLUDE = {
  raids: { where: { removedAt: null }, orderBy: RAID_ORDER },
  callOuts: { where: { endedAt: null }, select: { teamMemberId: true } },
  signUps: { where: { endedAt: null }, select: { teamMemberId: true } },
} as const;

export function pageNight(n: NightRow, counted: Set<string>, placeId: string | null, now: Date): PageNight {
  // A switched night keeps its earlier answers, which only count under their own kind.
  const outs = n.kind === "MANDATORY" ? n.callOuts : [];
  const ups = n.kind === "OFF_NIGHT" ? n.signUps : [];
  const out = outs.filter((c) => counted.has(c.teamMemberId)).length;
  return {
    id: n.id,
    kind: n.kind,
    startsAt: n.startsAt,
    endsAt: endsAt(n),
    lengthMinutes: n.lengthMinutes,
    movedFrom: n.movedFrom,
    weekly: n.teamNightId !== null,
    cancelled: n.cancelledAt !== null,
    started: n.startsAt <= now,
    raids: shapeRaids(n.raids, n),
    counts: { in: n.kind === "MANDATORY" ? counted.size - out : 0, out, signedUp: ups.filter((u) => counted.has(u.teamMemberId)).length },
    mine: placeId ? { out: outs.some((c) => c.teamMemberId === placeId), signedUp: ups.some((u) => u.teamMemberId === placeId) } : null,
  };
}

/** A place's coming nights (not yet ended), soonest first, with their own state on each. */
export async function comingNightsFor(place: { id: string; teamId: string }, guildId: string, take: number, now = new Date()): Promise<PageNight[]> {
  const [nights, people] = await Promise.all([
    prisma.raidNight.findMany({
      // Started nights stay until they end at most 12 hours later.
      where: { teamId: place.teamId, removedAt: null, startsAt: { gt: new Date(now.getTime() - 12 * 3600_000) } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: take + 4,
      include: NIGHT_INCLUDE,
    }),
    countedPlaces(place.teamId, guildId),
  ]);
  const counted = new Set(people.map((p) => p.teamMemberId));
  return nights.filter((n) => endsAt(n) > now).slice(0, take).map((n) => pageNight(n, counted, place.id, now));
}

/** The team's Schedule page: its weekly nights and the coming lockout weeks (this one first). */
export async function schedulePage(directory: MemberDirectory, actor: Actor, teamIdRaw: unknown): Promise<SchedulePage> {
  const teamId = asUuid(teamIdRaw);
  await authorize(directory, actor, "night.view", { teamId });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { guild: true } });
  if (team.removedAt) throw new TeamRemoved();
  const now = new Date();
  const from = weekStartOf(team.guild, now);
  const until = DateTime.fromJSDate(from).plus({ weeks: WEEKS_AHEAD }).toJSDate();
  const person = actingPerson(actor);
  const [weekly, nights, people, place, manage, removeOffNight] = await Promise.all([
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
      include: NIGHT_INCLUDE,
    }),
    countedPlaces(teamId, team.guildId),
    person ? prisma.teamMember.findFirst({ where: { teamId, personId: person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] } }, select: { id: true } }) : null,
    checkAccess(directory, actor, "raid.manage", { teamId }),
    checkAccess(directory, actor, "raid.removeOneOff", { teamId }),
  ]);
  const counted = new Set(people.map((p) => p.teamMemberId));
  const numbers = weeklyNumbers(weekly);
  const byWeek = new Map<number, PageNight[]>();
  for (let i = 0; i < WEEKS_AHEAD; i++) byWeek.set(DateTime.fromJSDate(from).plus({ weeks: i }).toMillis(), []);
  for (const n of nights) byWeek.get(n.weekStart.getTime())?.push(pageNight(n, counted, place?.id ?? null, now));
  return {
    teamId,
    teamName: team.name,
    timezone: team.guild.timezone,
    reset: { weekday: team.guild.resetWeekday, hour: team.guild.resetHour, minute: team.guild.resetMinute, timezone: team.guild.resetTimezone },
    can: { manage, removeOffNight: manage && removeOffNight },
    onTeam: place !== null,
    instances: INSTANCES,
    weekly: weekly.map((w) => ({
      id: w.id,
      weekday: w.weekday,
      hour: w.hour,
      minute: w.minute,
      lengthMinutes: w.lengthMinutes,
      raids: shapeRaids(w.raids.map((r) => ({ ...r, teamRaidId: r.id, number: numbers.get(r.id) ?? null, cancelledAt: null, closedAt: null, satOutNightId: null })), null),
    })),
    weeks: [...byWeek.entries()].map(([ms, list]) => ({ weekStart: new Date(ms), nights: list })),
  };
}

export interface NightPerson {
  teamMemberId: string;
  name: string | null;
  wowClass: string | null;
  type: "RAIDER" | "TRIAL";
  /** Their mapped role in the guild (the rank mark after the name). */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  role: SpecRole;
  spec: string | null;
  /** An off-spec in another role (an off-spec in the same role shows nothing). */
  offRole: SpecRole | null;
  offSpec: string | null;
  /** Raid nights: called out, and when. */
  out: boolean;
  outAt: Date | null;
  /** The viewer marked them out (an officer's switch): "Marked out by you". */
  outByMe: boolean;
  /** Off-night raids: signed up, and when. */
  signedUp: boolean;
  signedUpAt: Date | null;
  me: boolean;
}

export interface NightPage {
  night: PageNight;
  guildId: string;
  teamId: string;
  teamName: string;
  timezone: string;
  weekStart: Date;
  /** The lockout week's days (yyyy-MM-dd, in the guild's timezone), for Change day or time. */
  weekDays: string[];
  /** The team's other live, uncancelled nights in this lockout week, for Move to another night. */
  otherNights: { id: string; kind: NightKind; startsAt: Date; endsAt: Date }[];
  /** The raids that can be added (Add a raid on the Night page). */
  instances: { code: string; name: string; size: number }[];
  people: NightPerson[];
  can: { manage: boolean; attendance: boolean; removeOffNight: boolean };
  /** Officers only (attendance.manage), once a raid night has started: After the night's marks by place. Never sent to a Raider. */
  marks?: Record<string, "NO_SHOW" | "EXCUSED">;
}

const ROLE_ORDER: Record<SpecRole, number> = { TANK: 0, HEALER: 1, DAMAGE: 2 };

/** One night's page: its raids and who's coming (night.view on its team). */
export async function nightPage(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown }): Promise<NightPage> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new NightNotFound();
  await authorize(directory, actor, "night.view", { teamId: found.teamId });
  const stored = await prisma.raidNight.findUniqueOrThrow({
    where: { id },
    include: {
      team: { include: { guild: true } },
      raids: { where: { removedAt: null }, orderBy: RAID_ORDER },
      callOuts: { where: { endedAt: null }, select: { id: true, teamMemberId: true, createdAt: true } },
      signUps: { where: { endedAt: null }, select: { teamMemberId: true, createdAt: true } },
    },
  });
  // A switched night keeps its earlier answers, which only count under their own kind.
  const night = { ...stored, callOuts: stored.kind === "MANDATORY" ? stored.callOuts : [], signUps: stored.kind === "OFF_NIGHT" ? stored.signUps : [] };
  if (night.removedAt || night.team.removedAt) throw new NightNotFound();
  const person = actingPerson(actor);
  // Call-outs the viewer made for someone else (the audit row names them as actor).
  const byMe = new Set<string>();
  if (person && night.callOuts.length !== 0) {
    const rows = await prisma.auditLog.findMany({
      where: { action: "attendance.out", actorPersonId: person.id, targetIds: { hasSome: night.callOuts.map((c) => c.id) } },
      select: { targetIds: true, subjectIds: true },
    });
    for (const r of rows) if (!r.subjectIds.includes(person.id)) for (const t of r.targetIds) byMe.add(t);
  }
  const now = new Date();
  const [people, place, manage, attendance, removeOffNight, others] = await Promise.all([
    countedPlaces(night.teamId, night.guildId),
    person ? prisma.teamMember.findFirst({ where: { teamId: night.teamId, personId: person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] } }, select: { id: true } }) : null,
    checkAccess(directory, actor, "raid.manage", { teamId: night.teamId }),
    checkAccess(directory, actor, "attendance.manage", { teamId: night.teamId }),
    checkAccess(directory, actor, "raid.removeOneOff", { teamId: night.teamId }),
    prisma.raidNight.findMany({
      where: { teamId: night.teamId, removedAt: null, cancelledAt: null, weekStart: night.weekStart, id: { not: id }, startsAt: { gt: now } },
      orderBy: { startsAt: "asc" },
      select: { id: true, kind: true, startsAt: true, lengthMinutes: true },
    }),
  ]);
  const outAt = new Map(night.callOuts.map((c) => [c.teamMemberId, c.createdAt]));
  const upAt = new Map(night.signUps.map((u) => [u.teamMemberId, u.createdAt]));
  const counted = new Set(people.map((p) => p.teamMemberId));
  const levels = await mappedLevels(directory, night.guildId);
  const shaped: NightPerson[] = people
    .map((p: RosterPerson) => ({
      teamMemberId: p.teamMemberId,
      name: p.name,
      wowClass: p.wowClass,
      type: p.type as "RAIDER" | "TRIAL",
      lead: levels(p.discordId),
      role: p.role,
      spec: p.spec,
      offRole: p.offRole && p.offRole !== p.role ? p.offRole : null,
      offSpec: p.offRole && p.offRole !== p.role ? p.offSpec : null,
      out: outAt.has(p.teamMemberId),
      outAt: outAt.get(p.teamMemberId) ?? null,
      outByMe: night.callOuts.some((c) => c.teamMemberId === p.teamMemberId && byMe.has(c.id)),
      signedUp: upAt.has(p.teamMemberId),
      signedUpAt: upAt.get(p.teamMemberId) ?? null,
      me: place?.id === p.teamMemberId,
    }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") || a.teamMemberId.localeCompare(b.teamMemberId));
  const tz = night.team.guild.timezone;
  const start = DateTime.fromJSDate(night.weekStart).setZone(tz).startOf("day");
  // Tuesday to Monday (a time before the reset on the first day, or after it on the last, is still refused by core).
  const weekDays = Array.from({ length: 7 }, (_, i) => start.plus({ days: i }).toISODate()!);
  const out = night.callOuts.filter((c) => counted.has(c.teamMemberId)).length;
  return {
    night: {
      id,
      kind: night.kind,
      startsAt: night.startsAt,
      endsAt: endsAt(night),
      lengthMinutes: night.lengthMinutes,
      movedFrom: night.movedFrom,
      weekly: night.teamNightId !== null,
      cancelled: night.cancelledAt !== null,
      started: night.startsAt <= now,
      raids: shapeRaids(night.raids, night),
      counts: { in: night.kind === "MANDATORY" ? counted.size - out : 0, out: night.kind === "MANDATORY" ? out : 0, signedUp: night.signUps.filter((u) => counted.has(u.teamMemberId)).length },
      mine: place ? { out: outAt.has(place.id), signedUp: upAt.has(place.id) } : null,
    },
    guildId: night.guildId,
    teamId: night.teamId,
    teamName: night.team.name,
    timezone: tz,
    weekStart: night.weekStart,
    weekDays,
    otherNights: others.map((o) => ({ id: o.id, kind: o.kind, startsAt: o.startsAt, endsAt: endsAt(o) })),
    people: shaped,
    instances: INSTANCES,
    can: { manage, attendance, removeOffNight: manage && removeOffNight },
    ...(attendance && night.kind === "MANDATORY" && night.startsAt <= now ? { marks: await marksOf(id) } : {}),
  };
}
