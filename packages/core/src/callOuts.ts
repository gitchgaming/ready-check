import { prisma } from "./db.js";
import { actingPerson, authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { audited, NothingToChange, TeamRemoved } from "./teams.js";
import { lockTeamShare } from "./raidNights.js";
import { clearMarkInTx } from "./nightMarks.js";

// Piece 6: call-outs. Raiders and Trials are in for every raid night unless
// they call out; one call-out covers every raid that night. A raider calls
// out (or comes back in) for themselves, until the night starts, on a night
// that isn't cancelled and holds a raid that isn't (a night with no raids
// expects nobody). Freelancers don't call out: they'll sign up instead.
// Undo sets the state it names, never toggles, so pressing it twice is safe.
// Locks: guild row FOR SHARE, the team FOR SHARE, the person, the night FOR
// SHARE (cancelling and moving take it FOR UPDATE), then the call-out.

export const ATTENDANCE_REFUSALS = {
  not_found: "That raid night doesn't exist any more.",
  started: "That night has started, so it can't change now. Tell an officer.",
  cancelled: "That night is cancelled, so there's nothing to call out of.",
  no_raids: "That night has no raids planned, so nobody is expected.",
  not_on_team: "You're not a Raider or Trial on that team, so there's nothing to call out of.",
  team_removed: "That team has been removed.",
  off_night: "That's an off-night raid: it's opt-in, so sign up for it instead of calling out.",
  mandatory: "That's a raid night: you're in unless you call out, so there's nothing to sign up for.",
} as const;
export type AttendanceRefusalCode = keyof typeof ATTENDANCE_REFUSALS;

export class AttendanceRefused extends Error {
  constructor(readonly code: AttendanceRefusalCode) {
    super(ATTENDANCE_REFUSALS[code]);
    this.name = "AttendanceRefused";
  }
}

export function attendanceRefusal(err: unknown): AttendanceRefusalCode | undefined {
  if (err instanceof AttendanceRefused) return err.code;
  if (err instanceof TeamRemoved) return "team_removed";
  return undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000");

export interface AttendanceResult {
  nightId: string;
  teamId: string;
  teamName: string;
  startsAt: Date;
  out: boolean;
  /** False when they were already in that state (no audit row). */
  changed: boolean;
}

/** The active Raider or Trial place a person holds on a team, if any. */
const placeOf = (tx: Tx | typeof prisma, teamId: string, personId: string) =>
  tx.teamMember.findFirst({ where: { teamId, personId, endedAt: null, type: { in: ["RAIDER", "TRIAL"] } } });

/**
 * Calls the actor out of a night (out true), back in (false), or the other
 * way round from where they are ("toggle", decided under the locks).
 * signup.own on the night's team.
 */
export async function setAttendance(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; out: boolean | "toggle" }): Promise<AttendanceResult> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new AttendanceRefused("not_found");
  const person = actingPerson(actor);
  await authorize(directory, actor, "signup.own", { teamId: found.teamId });
  if (!person) throw new AttendanceRefused("not_on_team");
  return change(actor, id, found.teamId, { personId: person.id }, input.out, false);
}

/**
 * An officer calls someone out of a night, or back in (attendance.manage on
 * the night's team). The place must be an active Raider or Trial place on
 * that team. Unlike a raider, an officer can still change a night that has
 * started (they're fixing the record); a cancelled night or one with no
 * raids still can't be called out of. The audit row names the officer as
 * actor and the person as subject.
 */
export async function setAttendanceFor(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidNightId: unknown; teamMemberId: unknown; out: boolean },
): Promise<AttendanceResult> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new AttendanceRefused("not_found");
  const teamMemberId = asUuid(input.teamMemberId);
  await authorize(directory, actor, "attendance.manage", { teamId: found.teamId, teamMemberId });
  const place = await prisma.teamMember.findUnique({ where: { id: teamMemberId }, select: { personId: true, teamId: true } });
  if (!place || place.teamId !== found.teamId) throw new AttendanceRefused("not_on_team");
  return change(actor, id, found.teamId, { personId: place.personId, teamMemberId }, input.out === true, true);
}

async function change(
  actor: Actor,
  id: string,
  teamId: string,
  who: { personId: string; teamMemberId?: string },
  wanted: boolean | "toggle",
  byOfficer: boolean,
): Promise<AttendanceResult> {
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    await lockPersonCharacters(tx, who.personId);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "RaidNight" WHERE "id" = ${id}::uuid FOR SHARE`;
    if (rows.length === 0) throw new AttendanceRefused("not_found");
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id }, include: { raids: { where: { removedAt: null, cancelledAt: null } } } });
    if (night.removedAt) throw new AttendanceRefused("not_found");
    // Call-outs belong to raid nights; off-night raids are signed up for.
    if (night.kind !== "MANDATORY") throw new AttendanceRefused("off_night");
    const place = await placeOf(tx, team.id, who.personId);
    if (!place || (who.teamMemberId && place.id !== who.teamMemberId)) throw new AttendanceRefused("not_on_team");
    const live = await tx.callOut.findFirst({ where: { raidNightId: id, teamMemberId: place.id, endedAt: null } });
    const out = wanted === "toggle" ? !live : wanted;
    const result = (changed: boolean): AttendanceResult => ({ nightId: id, teamId: team.id, teamName: team.name, startsAt: night.startsAt, out, changed });
    if (Boolean(live) === out) throw new NothingToChange(result(false));
    if (!byOfficer && night.startsAt <= new Date()) throw new AttendanceRefused("started");
    // Coming back in is always allowed; calling out needs something to miss.
    if (out && night.cancelledAt) throw new AttendanceRefused("cancelled");
    if (out && night.raids.length === 0) throw new AttendanceRefused("no_raids");
    const by = byOfficer ? { byOfficer: true } : undefined;
    if (out) {
      const row = await tx.callOut.create({ data: { guildId: team.guildId, teamId: team.id, raidNightId: id, teamMemberId: place.id, personId: who.personId } });
      // A call-out takes the place of an After the night mark.
      await clearMarkInTx(tx, id, place.id);
      return { result: result(true), entry: { action: "attendance.out", guildId: team.guildId, teamId: team.id, subjectIds: [who.personId], targetIds: [id, row.id], change: by } };
    }
    await tx.callOut.update({ where: { id: live!.id }, data: { endedAt: new Date() } });
    return { result: result(true), entry: { action: "attendance.in", guildId: team.guildId, teamId: team.id, subjectIds: [who.personId], targetIds: [id, live!.id], change: by } };
  });
}

export interface SignUpResult {
  nightId: string;
  teamId: string;
  teamName: string;
  startsAt: Date;
  signedUp: boolean;
  /** False when they were already in that state (no audit row). */
  changed: boolean;
}

/**
 * Signs the actor up for an off-night raid (on true) or cancels it (false).
 * Off-night raids are opt-in and never count for attendance: the lineup's
 * pool is who signed up, with no spot limit. A Raider or Trial of the team
 * signs up for themselves (signup.own) until the night starts; a cancelled
 * night or one with no raids can't be signed up for, but a sign-up can
 * always be cancelled before it starts.
 */
export async function setSignUp(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; on: boolean | "toggle" }): Promise<SignUpResult> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new AttendanceRefused("not_found");
  const person = actingPerson(actor);
  await authorize(directory, actor, "signup.own", { teamId: found.teamId });
  if (!person) throw new AttendanceRefused("not_on_team");
  return changeSignUp(actor, id, found.teamId, { personId: person.id }, input.on === "toggle" ? "toggle" : input.on === true, false);
}

/**
 * An officer signs someone up for an off-night raid or takes them off
 * (attendance.manage on its team), even after it starts: they're fixing
 * the record. The audit row names the officer as actor and the person as
 * subject.
 */
export async function setSignUpFor(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; teamMemberId: unknown; on: boolean }): Promise<SignUpResult> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new AttendanceRefused("not_found");
  const teamMemberId = asUuid(input.teamMemberId);
  await authorize(directory, actor, "attendance.manage", { teamId: found.teamId, teamMemberId });
  const place = await prisma.teamMember.findUnique({ where: { id: teamMemberId }, select: { personId: true, teamId: true } });
  if (!place || place.teamId !== found.teamId) throw new AttendanceRefused("not_on_team");
  return changeSignUp(actor, id, found.teamId, { personId: place.personId, teamMemberId }, input.on === true, true);
}

async function changeSignUp(
  actor: Actor,
  id: string,
  teamId: string,
  who: { personId: string; teamMemberId?: string },
  wanted: boolean | "toggle",
  byOfficer: boolean,
): Promise<SignUpResult> {
  const person = { id: who.personId };
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, teamId);
    await lockPersonCharacters(tx, person.id);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "RaidNight" WHERE "id" = ${id}::uuid FOR SHARE`;
    if (rows.length === 0) throw new AttendanceRefused("not_found");
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id }, include: { raids: { where: { removedAt: null, cancelledAt: null } } } });
    if (night.removedAt) throw new AttendanceRefused("not_found");
    if (night.kind !== "OFF_NIGHT") throw new AttendanceRefused("mandatory");
    const place = await placeOf(tx, team.id, person.id);
    if (!place || (who.teamMemberId && place.id !== who.teamMemberId)) throw new AttendanceRefused("not_on_team");
    const live = await tx.signUp.findFirst({ where: { raidNightId: id, teamMemberId: place.id, endedAt: null } });
    const on = wanted === "toggle" ? !live : wanted;
    const result = (changed: boolean): SignUpResult => ({ nightId: id, teamId: team.id, teamName: team.name, startsAt: night.startsAt, signedUp: on, changed });
    if (Boolean(live) === on) throw new NothingToChange(result(false));
    if (!byOfficer && night.startsAt <= new Date()) throw new AttendanceRefused("started");
    if (on && night.cancelledAt) throw new AttendanceRefused("cancelled");
    if (on && night.raids.length === 0) throw new AttendanceRefused("no_raids");
    const by = byOfficer ? { byOfficer: true } : undefined;
    if (on) {
      const row = await tx.signUp.create({ data: { guildId: team.guildId, teamId: team.id, raidNightId: id, teamMemberId: place.id, personId: person.id } });
      return { result: result(true), entry: { action: "signup.on", guildId: team.guildId, teamId: team.id, subjectIds: [person.id], targetIds: [id, row.id], change: by } };
    }
    await tx.signUp.update({ where: { id: live!.id }, data: { endedAt: new Date() } });
    return { result: result(true), entry: { action: "signup.off", guildId: team.guildId, teamId: team.id, subjectIds: [person.id], targetIds: [id, live!.id], change: by } };
  });
}

export interface MyNight {
  id: string;
  startsAt: Date;
  weekly: boolean;
  cancelled: boolean;
  raids: { instance: string; size: number; title: string | null; cancelled: boolean }[];
  out: boolean;
}

export interface MyTeam {
  teamId: string;
  teamName: string;
  timezone: string;
  type: "RAIDER" | "TRIAL";
  nights: MyNight[];
  /** Coming off-night raids, opt-in, with whether they're signed up (My attendance in Discord). */
  offNights: (MyNight & { signedUp: boolean })[];
}

/** How many nights the personal view lists per team. */
export const MY_NIGHTS_MAX = 25;

/**
 * The actor's own coming nights, for each team in the server's guilds where
 * they're a Raider or Trial (signup.own on each), nights that haven't
 * started, soonest first.
 */
export async function myAttendance(directory: MemberDirectory, actor: Actor, input: { serverId: string; teamId?: unknown }): Promise<MyTeam[]> {
  const person = actingPerson(actor);
  if (!person) return [];
  const places = await prisma.teamMember.findMany({
    where: {
      personId: person.id,
      endedAt: null,
      type: { in: ["RAIDER", "TRIAL"] },
      team: { removedAt: null, guild: { serverId: input.serverId }, ...(input.teamId !== undefined ? { id: asUuid(input.teamId) } : {}) },
    },
    include: { team: { include: { guild: { select: { timezone: true } } } } },
    orderBy: [{ team: { createdAt: "asc" } }, { teamId: "asc" }],
  });
  const now = new Date();
  const out: MyTeam[] = [];
  for (const place of places) {
    try {
      await authorize(directory, actor, "signup.own", { teamId: place.teamId });
    } catch {
      continue;
    }
    const nights = await prisma.raidNight.findMany({
      // Attendance is raid nights only: off-night raids are opt-in.
      where: { teamId: place.teamId, removedAt: null, kind: "MANDATORY", startsAt: { gt: now } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: MY_NIGHTS_MAX,
      include: {
        raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] },
        callOuts: { where: { teamMemberId: place.id, endedAt: null }, select: { id: true } },
      },
    });
    const offNights = await prisma.raidNight.findMany({
      where: { teamId: place.teamId, removedAt: null, kind: "OFF_NIGHT", startsAt: { gt: now } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: MY_NIGHTS_MAX,
      include: {
        raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] },
        signUps: { where: { teamMemberId: place.id, endedAt: null }, select: { id: true } },
      },
    });
    out.push({
      teamId: place.teamId,
      teamName: place.team.name,
      timezone: place.team.guild.timezone,
      type: place.type as "RAIDER" | "TRIAL",
      nights: nights.map((n) => ({
        id: n.id,
        startsAt: n.startsAt,
        weekly: n.teamNightId !== null,
        cancelled: n.cancelledAt !== null,
        raids: n.raids.map((r) => ({ instance: r.instance, size: r.size, title: r.title, cancelled: r.cancelledAt !== null })),
        out: n.callOuts.length > 0,
      })),
      offNights: offNights.map((n) => ({
        id: n.id,
        startsAt: n.startsAt,
        weekly: false,
        cancelled: n.cancelledAt !== null,
        raids: n.raids.map((r) => ({ instance: r.instance, size: r.size, title: r.title, cancelled: r.cancelledAt !== null })),
        out: false,
        signedUp: n.signUps.length > 0,
      })),
    });
  }
  return out;
}
