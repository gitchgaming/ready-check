import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { authorize, checkAccess, actingPerson, mappedLevels, type Actor, type MemberDirectory } from "./accessControl.js";
import { TeamRemoved } from "./teams.js";
import { countedAt, countedPlaces, countsOf, freelancerCheck, freelancerPeople, guildFreelancers, NightNotFound, whosIn } from "./nightRoster.js";
import { endsAt, nightOver, inLockoutOrder, weekStartOf, WEEKS_AHEAD } from "./raidNights.js";
import { marksOf } from "./nightMarks.js";
import { weeklyNumbers } from "./raidNumbers.js";
import { nameRaid, readLockouts, type LockoutRaid, type PageRaid, type WeeklyPageRaid } from "./lockoutRaids.js";
import { INSTANCE_CODES, RAID_INSTANCES } from "./raidInstances.js";
import type { Guild, NightKind, SpecRole, Team } from "./generated/prisma/client.js";

// The site's Schedule and Night pages (night.view: the team's own people
// and officers). Both read everything a page shows in one answer, with the
// counts worked out here so every number agrees with the rest of the page.
// Names are roster mains' only; nothing officers-only is here.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000");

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
  /** Over: an hour past its end. */
  ended: boolean;
  /** The raids on it, and those that ran on it and moved on since. */
  raids: PageRaid[];
  /** Raid nights: who's in (Freelancers brought in too) and out, and who's on the bench. Off-night raids: who signed up. */
  counts: { in: number; out: number; bench: number; signedUp: number };
  /** On a night that has started: how many were marked No-show. The guild's to see (the owner, 2027-01-02), like the marks. */
  noShows?: number;
  /** The viewer's own state, when they're a Raider or Trial on the team, or a Freelancer. */
  mine: MyState | null;
}

export interface MyState {
  out: boolean;
  signedUp: boolean;
  /** They sign up for either kind of night, and never call out. */
  freelancer: boolean;
  /** A Freelancer an officer brought in to a Mandatory night. */
  broughtIn: boolean;
}

export interface ScheduleWeek {
  weekStart: Date;
  nights: PageNight[];
  /** Every raid of the lockout, wherever it is. */
  raids: LockoutRaid[];
}

export interface SchedulePage {
  teamId: string;
  teamName: string;
  timezone: string;
  /** The lockout reset, as the guild sets it. */
  reset: { weekday: number; hour: number; minute: number; timezone: string };
  can: { manage: boolean; removeOffNight: boolean };
  onTeam: boolean;
  /** The viewer is a Freelancer in the guild, so they sign up for its nights. */
  freelancer: boolean;
  instances: { code: string; name: string; size: number }[];
  weekly: { id: string; weekday: number; hour: number; minute: number; lengthMinutes: number; raids: WeeklyPageRaid[] }[];
  weeks: ScheduleWeek[];
}

const INSTANCES = INSTANCE_CODES.map((code) => ({ code, name: RAID_INSTANCES[code].name, size: RAID_INSTANCES[code].size })).sort((a, b) => a.size - b.size);

/** A dated night as the pages draw it, with someone's own state when placeId is theirs. */
export type NightRow = {
  id: string;
  kind: NightKind;
  startsAt: Date;
  lengthMinutes: number;
  movedFrom: Date | null;
  teamNightId: string | null;
  cancelledAt: Date | null;
  callOuts: { teamMemberId: string }[];
  signUps: { personId: string; broughtInAt: Date | null }[];
};

/** The include that reads a NightRow's call-outs and sign-ups. */
export const NIGHT_INCLUDE = {
  callOuts: { where: { endedAt: null }, select: { teamMemberId: true } },
  signUps: { where: { endedAt: null }, select: { personId: true, broughtInAt: true } },
} as const;

/** Whose page it is: their place on the team, or a Freelancer's sign-ups. */
export interface Viewer {
  personId: string;
  placeId: string | null;
}

/** The viewer's own place on a team, or that they're a Freelancer in its guild; null when neither. */
async function viewerOf(personId: string | undefined, teamId: string, guildId: string): Promise<Viewer | null> {
  if (!personId) return null;
  const place = await prisma.teamMember.findFirst({ where: { teamId, personId, endedAt: null, type: { in: ["RAIDER", "TRIAL"] } }, select: { id: true } });
  if (place) return { personId, placeId: place.id };
  return (await freelancerCheck(prisma, guildId, [personId]))(personId) ? { personId, placeId: null } : null;
}

function mineOn(n: NightRow, viewer: Viewer | null): MyState | null {
  if (!viewer) return null;
  const up = n.signUps.find((u) => u.personId === viewer.personId);
  // A switched night keeps its earlier answers, which only count under their own kind.
  if (viewer.placeId) return { out: n.kind === "MANDATORY" && n.callOuts.some((c) => c.teamMemberId === viewer.placeId), signedUp: n.kind === "OFF_NIGHT" && !!up, freelancer: false, broughtIn: false };
  return { out: false, signedUp: !!up, freelancer: true, broughtIn: n.kind === "MANDATORY" && !!up?.broughtInAt };
}

type IsFreelancer = (personId: string, at?: Date) => boolean;

function pageNight(n: NightRow, raids: PageRaid[], counted: ReadonlyMap<string, string>, free: IsFreelancer, viewer: Viewer | null, now: Date): PageNight {
  const who = whosIn(n, counted, (id) => free(id, n.startsAt <= now ? n.startsAt : undefined));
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
    ended: nightOver(n, now),
    raids,
    counts: countsOf(who),
    mine: mineOn(n, viewer),
  };
}

/** A team's coming nights (not yet ended), soonest first, with the person's own state on each (their place's, or a Freelancer's). */
export async function comingNightsFor(personId: string | undefined, teamId: string, guildId: string, take: number, now = new Date()): Promise<PageNight[]> {
  const [nights, people, then, guild, viewer] = await Promise.all([
    prisma.raidNight.findMany({
      // Started nights stay until they end at most 12 hours later.
      where: { teamId, removedAt: null, startsAt: { gt: new Date(now.getTime() - 12 * 3600_000) } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: take + 4,
      include: NIGHT_INCLUDE,
    }),
    countedPlaces(teamId, guildId),
    countedAt(teamId),
    prisma.guild.findUniqueOrThrow({ where: { id: guildId } }),
    viewerOf(personId, teamId, guildId),
  ]);
  const counted = new Map(people.map((p) => [p.teamMemberId, p.personId]));
  const coming = nights.filter((n) => endsAt(n) > now).slice(0, take);
  const lockouts = await readLockouts(teamId, guild, coming.map((n) => n.weekStart), now);
  const free = await freelancerCheck(prisma, guildId, coming.flatMap((n) => n.signUps.map((u) => u.personId)));
  return coming.map((n) => pageNight(n, lockouts.on(n), n.startsAt <= now ? then(n.startsAt) : counted, free, viewer, now));
}

/** The team's Schedule page: its weekly nights and the coming lockout weeks (this one first). */
export async function schedulePage(directory: MemberDirectory, actor: Actor, teamIdRaw: unknown): Promise<SchedulePage> {
  const teamId = asUuid(teamIdRaw);
  await authorize(directory, actor, "night.view", { teamId });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { guild: true } });
  if (team.removedAt) throw new TeamRemoved();
  const now = new Date();
  const from = weekStartOf(team.guild, now);
  // Each reset on its own, so a clock change between two never shifts the later ones.
  const weekStarts = Array.from({ length: WEEKS_AHEAD }, (_, i) => weekStartOf(team.guild, new Date(from.getTime() + (i * 7 + 1) * 86_400_000)));
  const person = actingPerson(actor);
  const [weekly, viewer, manage, removeOffNight] = await Promise.all([
    prisma.teamNight
      .findMany({
        where: { teamId, removedAt: null },
        orderBy: [{ weekday: "asc" }, { hour: "asc" }, { minute: "asc" }],
        include: { raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { createdAt: "asc" }, { id: "asc" }] } },
      })
      .then((w) => inLockoutOrder(w, team.guild.resetWeekday)),
    viewerOf(person?.id, teamId, team.guildId),
    checkAccess(directory, actor, "raid.manage", { teamId }),
    checkAccess(directory, actor, "raid.removeOneOff", { teamId }),
  ]);
  const numbers = weeklyNumbers(weekly);
  return {
    teamId,
    teamName: team.name,
    timezone: team.guild.timezone,
    reset: { weekday: team.guild.resetWeekday, hour: team.guild.resetHour, minute: team.guild.resetMinute, timezone: team.guild.resetTimezone },
    can: { manage, removeOffNight: manage && removeOffNight },
    onTeam: !!viewer?.placeId,
    freelancer: viewer !== null && !viewer.placeId,
    instances: INSTANCES,
    weekly: weekly.map((w) => ({
      id: w.id,
      weekday: w.weekday,
      hour: w.hour,
      minute: w.minute,
      lengthMinutes: w.lengthMinutes,
      raids: w.raids.map((r) => nameRaid({ ...r, number: numbers.get(r.id) ?? null })),
    })),
    weeks: await readWeeks(directory, actor, team, weekStarts, viewer, now),
  };
}

/** Lockouts as the pages draw them: each one's nights and raids. */
async function readWeeks(directory: MemberDirectory, actor: Actor, team: Team & { guild: Guild }, weekStarts: Date[], viewer: Viewer | null, now: Date): Promise<ScheduleWeek[]> {
  const teamId = team.id;
  const [nights, people, then, lockouts, attendance] = await Promise.all([
    prisma.raidNight.findMany({
      where: { teamId, removedAt: null, weekStart: { in: weekStarts } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      include: NIGHT_INCLUDE,
    }),
    countedPlaces(teamId, team.guildId),
    countedAt(teamId),
    readLockouts(teamId, team.guild, weekStarts, now),
    // Attendance is the guild's to see (the owner, 2027-01-02): whoever may read the schedule reads its no-shows.
    checkAccess(directory, actor, "night.view", { teamId }),
  ]);
  const counted = new Map(people.map((p) => [p.teamMemberId, p.personId]));
  const free = await freelancerCheck(prisma, team.guildId, nights.flatMap((n) => n.signUps.map((u) => u.personId)));
  const started = nights.filter((n) => !n.cancelledAt && n.startsAt <= now).map((n) => n.id);
  const marks = attendance && started.length ? await prisma.nightMark.findMany({ where: { raidNightId: { in: started }, mark: "NO_SHOW" }, select: { raidNightId: true, personId: true } }) : [];
  return weekStarts.map((weekStart) => ({
    weekStart,
    nights: nights
      .filter((n) => n.weekStart.getTime() === weekStart.getTime())
      .map((n) => {
        const who = n.startsAt <= now ? then(n.startsAt) : counted;
        const placed = new Set(who.values());
        return {
          ...pageNight(n, lockouts.on(n), who, free, viewer, now),
          ...(attendance && started.includes(n.id) ? { noShows: marks.filter((m) => m.raidNightId === n.id && (placed.has(m.personId) || free(m.personId, n.startsAt))).length } : {}),
        };
      }),
    raids: lockouts.inWeek(weekStart),
  }));
}

/** How many earlier lockouts Past shows at a time. */
export const PAST_WEEKS = 4;
/** Before any team here; Postgres can't hold every date a page may send. */
const OLDEST = new Date(0);

export interface PastLockouts {
  weeks: ScheduleWeek[];
  /** How many older ones the next page would add (at most PAST_WEEKS); 0 at the team's first night. */
  older: number;
}

/** The lockouts before this one that had a night, newest first, a few at a time (night.view). `before` is the last page's oldest. */
export async function pastLockouts(directory: MemberDirectory, actor: Actor, input: { teamId: unknown; before?: unknown }): Promise<PastLockouts> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "night.view", { teamId });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { guild: true } });
  if (team.removedAt) throw new TeamRemoved();
  const now = new Date();
  const current = weekStartOf(team.guild, now);
  const asked = typeof input.before === "string" ? new Date(input.before) : current;
  // Junk, a time still to come, or a year Postgres can't hold starts at the newest.
  const before = asked >= OLDEST && asked <= current ? asked : current;
  const found = await prisma.raidNight.findMany({
    where: { teamId, removedAt: null, weekStart: { lt: before } },
    distinct: ["weekStart"],
    orderBy: { weekStart: "desc" },
    select: { weekStart: true },
    take: PAST_WEEKS * 2,
  });
  const person = actingPerson(actor);
  const viewer = await viewerOf(person?.id, teamId, team.guildId);
  const weeks = found.slice(0, PAST_WEEKS).map((n) => n.weekStart);
  return { weeks: await readWeeks(directory, actor, team, weeks, viewer, now), older: Math.max(0, found.length - PAST_WEEKS) };
}

export interface NightPerson {
  /** Their place; null for a Freelancer, who has none. */
  teamMemberId: string | null;
  /** A Freelancer's membership, which officers' changes name; null for the team's own. */
  memberId: string | null;
  name: string | null;
  wowClass: string | null;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  /** A Freelancer an officer brought in to a Mandatory night; false on the bench (and for everyone else). */
  broughtIn: boolean;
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
  /** On a night that has started: they've left the team since. */
  left: boolean;
  /** Their place then has ended, so its answer can't change (they may be back on a new one). */
  placeEnded: boolean;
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
  /** The lockout's nights, this one too, for moving its raids; `raids` is how many each holds. */
  nights: { id: string; kind: NightKind; startsAt: Date; cancelled: boolean; started: boolean; ended: boolean; raids: number }[];
  /** The raids that can be added (Add a raid on the Night page). */
  instances: { code: string; name: string; size: number }[];
  people: NightPerson[];
  /** The viewer's own name and class, when they're a Freelancer who hasn't signed up on a Mandatory night (so isn't in `people`). */
  notUp: { name: string | null; wowClass: string | null } | null;
  can: { manage: boolean; attendance: boolean; removeOffNight: boolean };
  /**
   * Once a night has started: attendance marks, by place or, for a Freelancer, membership. The guild's to see (the
   * owner, 2027-01-02); only officers set them, and who set one never leaves core.
   */
  marks?: Record<string, "NO_SHOW" | "EXCUSED">;
}

/** What a row on the Night page is known by: their place, or a Freelancer's membership. */
export const rowId = (p: { teamMemberId: string | null; memberId: string | null }): string => p.teamMemberId ?? p.memberId ?? "";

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
      callOuts: { where: { endedAt: null }, select: { id: true, teamMemberId: true, createdAt: true } },
      signUps: { where: { endedAt: null }, select: { personId: true, createdAt: true, broughtInAt: true } },
    },
  });
  // A switched night keeps its earlier answers, which only count under their own kind.
  const night = { ...stored, callOuts: stored.kind === "MANDATORY" ? stored.callOuts : [] };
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
  const started = night.startsAt <= now;
  const [people, viewer, free, manage, attendance, removeOffNight, nights, lockouts] = await Promise.all([
    countedPlaces(night.teamId, night.guildId, started ? night.startsAt : undefined),
    viewerOf(person?.id, night.teamId, night.guildId),
    freelancerCheck(prisma, night.guildId, night.signUps.map((u) => u.personId)),
    checkAccess(directory, actor, "raid.manage", { teamId: night.teamId }),
    checkAccess(directory, actor, "attendance.manage", { teamId: night.teamId }),
    checkAccess(directory, actor, "raid.removeOneOff", { teamId: night.teamId }),
    prisma.raidNight.findMany({
      where: { teamId: night.teamId, removedAt: null, weekStart: night.weekStart },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      select: { id: true, kind: true, startsAt: true, lengthMinutes: true, cancelledAt: true, _count: { select: { raids: { where: { removedAt: null } } } } },
    }),
    readLockouts(night.teamId, night.team.guild, [night.weekStart], now),
  ]);
  const outAt = new Map(night.callOuts.map((c) => [c.teamMemberId, c.createdAt]));
  const optional = night.kind === "OFF_NIGHT";
  const upOf = new Map(night.signUps.map((u) => [u.personId, u]));
  const counted = new Map(people.map((p) => [p.teamMemberId, p.personId]));
  const who = whosIn(night, counted, (personId) => free(personId, started ? night.startsAt : undefined));
  // An Optional night lists every Freelancer, as anyone may sign up (owner, 2027-01-01); a Mandatory one only those who did.
  const everyFreelancer = optional ? await guildFreelancers(night.guildId, started ? night.startsAt : undefined) : [];
  const freelancers = await freelancerPeople(night.guildId, [...new Set([...who.broughtIn, ...who.bench, ...who.freelancers, ...everyFreelancer])]);
  const [self] = viewer && !viewer.placeId && !freelancers.some((p) => p.personId === viewer.personId) ? await freelancerPeople(night.guildId, [viewer.personId]) : [];
  const levels = await mappedLevels(directory, night.guildId);
  const shaped: NightPerson[] = [...people.map((p) => ({ ...p, memberId: null })), ...freelancers.map((p) => ({ ...p, teamMemberId: null, placeEnded: p.left }))]
    .map((p) => ({
      teamMemberId: p.teamMemberId,
      memberId: p.memberId,
      name: p.name,
      wowClass: p.wowClass,
      type: p.type,
      broughtIn: p.memberId !== null && !optional && !!upOf.get(p.personId)?.broughtInAt,
      lead: levels(p.discordId),
      role: p.role,
      spec: p.spec,
      offRole: p.offRole && p.offRole !== p.role ? p.offRole : null,
      offSpec: p.offRole && p.offRole !== p.role ? p.offSpec : null,
      out: p.teamMemberId !== null && outAt.has(p.teamMemberId),
      outAt: (p.teamMemberId && outAt.get(p.teamMemberId)) || null,
      outByMe: night.callOuts.some((c) => c.teamMemberId === p.teamMemberId && byMe.has(c.id)),
      signedUp: (optional || p.memberId !== null) && upOf.has(p.personId),
      signedUpAt: ((optional || p.memberId !== null) && upOf.get(p.personId)?.createdAt) || null,
      me: viewer !== null && (p.teamMemberId ? viewer.placeId === p.teamMemberId : viewer.personId === p.personId),
      left: p.left,
      placeEnded: p.placeEnded,
    }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") || rowId(a).localeCompare(rowId(b)));
  const tz = night.team.guild.timezone;
  const start = DateTime.fromJSDate(night.weekStart).setZone(tz).startOf("day");
  // Tuesday to Monday (a time before the reset on the first day, or after it on the last, is still refused by core).
  const weekDays = Array.from({ length: 7 }, (_, i) => start.plus({ days: i }).toISODate()!);
  return {
    night: pageNight(night, lockouts.on(night), counted, free, viewer, now),
    guildId: night.guildId,
    teamId: night.teamId,
    teamName: night.team.name,
    timezone: tz,
    weekStart: night.weekStart,
    weekDays,
    nights: nights.map((n) => ({
      id: n.id,
      kind: n.kind,
      startsAt: n.startsAt,
      cancelled: n.cancelledAt !== null,
      started: n.startsAt <= now,
      ended: nightOver(n, now),
      raids: n._count.raids,
    })),
    people: shaped,
    notUp: self ? { name: self.name, wowClass: self.wowClass } : null,
    instances: INSTANCES,
    can: { manage, attendance, removeOffNight: manage && removeOffNight },
    // Read behind night.view, like the page: marks are the guild's to see, set only where `can.attendance`.
    ...(started ? { marks: await marksFor(id, [...people.map((p) => ({ id: p.teamMemberId, personId: p.personId })), ...freelancers.map((p) => ({ id: p.memberId, personId: p.personId }))]) } : {}),
  };
}

/** A night's marks for the rows shown, by row. */
async function marksFor(raidNightId: string, rows: { id: string; personId: string }[]): Promise<Record<string, "NO_SHOW" | "EXCUSED">> {
  const marks = await marksOf(raidNightId);
  return Object.fromEntries(rows.flatMap((r) => (marks.has(r.personId) ? [[r.id, marks.get(r.personId)!]] : [])));
}
