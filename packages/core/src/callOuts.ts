import { prisma } from "./db.js";
import { actingPerson, authorize, checkAccess, type Actor, type MemberDirectory } from "./accessControl.js";
import type { AuditEntry, Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { audited, NothingToChange, TeamRemoved } from "./teams.js";
import { lockTeamShare } from "./raidNights.js";
import { clearMarkInTx } from "./nightMarks.js";
import { coveredStart, freelancerCheck } from "./nightRoster.js";
import { RAID_ORDER } from "./raidInstances.js";
import { HOLDS_INCLUDE, nightHolds, raidOff } from "./raidState.js";

// Piece 6: call-outs. Raiders and Trials are in for every raid night unless
// they call out; one call-out covers every raid that night. A raider calls
// out (or comes back in) for themselves, until the night starts, on a night
// that isn't cancelled and holds a raid that isn't (a night with no raids
// expects nobody). Freelancers (anyone approved in the guild with no Raider or
// Trial place) don't call out: they sign up for any live night of either kind.
// On a Mandatory night they wait on the bench until an officer brings them in.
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
  off_night: "That's an Optional night: sign up for it instead of calling out.",
  mandatory: "That's a Mandatory night: you're in unless you call out.",
  not_member: "They're not in the guild any more.",
  other_team: "You're on another of the guild's teams, so you can't sign up for this one's raids yet.",
  not_freelancer: "They're on the team now, so they're in unless they call out.",
  no_bench: "That's an Optional night: everyone who signed up is in.",
  marked_no_show: "They're marked No-show. Change that to Was there first.",
  joined_since: "They joined the team after that night started.",
  not_signed_up: "They're not signed up for that night any more.",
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

const teamOfNight = async (id: string): Promise<string> => {
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new AttendanceRefused("not_found");
  return found.teamId;
};

/** Who an officer's change is about: a place on the team, or a Freelancer's membership. */
interface Who {
  personId: string;
  teamMemberId?: string;
  memberId?: string;
}

/** The night and its team, locked in order: guild, team, person, night. */
async function lockNight(tx: Tx, id: string, teamId: string, personId: string) {
  const team = await lockTeamShare(tx, teamId);
  await lockPersonCharacters(tx, personId);
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "RaidNight" WHERE "id" = ${id}::uuid FOR SHARE`;
  if (rows.length === 0) throw new AttendanceRefused("not_found");
  const night = await tx.raidNight.findUniqueOrThrow({ where: { id }, include: HOLDS_INCLUDE });
  if (night.removedAt) throw new AttendanceRefused("not_found");
  return { team, night };
}
type LockedNight = Awaited<ReturnType<typeof lockNight>>;

const liveSignUp = (tx: Tx, raidNightId: string, personId: string) => tx.signUp.findFirst({ where: { raidNightId, personId, endedAt: null } });

/** Ends a sign-up, and an officer's choice with it (rule sign_up_brought_in; the audit log keeps the history). */
const endSignUp = (tx: Tx, id: string) => tx.signUp.update({ where: { id }, data: { endedAt: new Date(), broughtInAt: null, broughtInById: null } });

/** With the locks held: whether the member is approved and not forgotten now (removal takes the person's lock too). */
async function stillMember(tx: Tx, guildId: string, personId: string): Promise<boolean> {
  return (await tx.guildMember.count({ where: { guildId, personId, status: "APPROVED", person: { forgottenAt: null } } })) > 0;
}

/**
 * With the locks held: refuses anyone who isn't a Freelancer for this night.
 * An officer correcting a night that has started goes by who they were then,
 * so joining the team since changes nothing about it.
 */
async function mustBeFreelancer(tx: Tx, { team, night }: LockedNight, personId: string, byOfficer: boolean): Promise<void> {
  if (!(await stillMember(tx, team.guildId, personId))) throw new AttendanceRefused(byOfficer ? "not_member" : "not_on_team");
  const at = byOfficer && night.startsAt <= new Date() ? night.startsAt : undefined;
  if ((await freelancerCheck(tx, team.guildId, [personId]))(personId, at)) return;
  if (byOfficer) throw new AttendanceRefused("not_freelancer");
  throw new AttendanceRefused("other_team");
}

/**
 * Calls the actor out of a night (out true), back in (false), or the other
 * way round from where they are ("toggle", decided under the locks).
 * callout.own on the night's team.
 */
export async function setAttendance(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; out: boolean | "toggle" }): Promise<AttendanceResult> {
  const id = asUuid(input.raidNightId);
  const teamId = await teamOfNight(id);
  const person = actingPerson(actor);
  await authorize(directory, actor, "callout.own", { teamId });
  if (!person) throw new AttendanceRefused("not_on_team");
  return audited(actor, async (tx) => changeInTx(tx, await lockNight(tx, id, teamId, person.id), { personId: person.id }, input.out, false));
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
  const teamId = await teamOfNight(id);
  const who = await whoFor(directory, actor, teamId, { teamMemberId: input.teamMemberId });
  return audited(actor, async (tx) => changeInTx(tx, await lockNight(tx, id, teamId, who.personId), who, input.out === true, true));
}

/** Authorizes an officer's change (attendance.manage) and reads who it's about, from the record named. */
async function whoFor(directory: MemberDirectory, actor: Actor, teamId: string, input: { teamMemberId?: unknown; memberId?: unknown }): Promise<Who> {
  if (input.memberId !== undefined) {
    const memberId = asUuid(input.memberId);
    await authorize(directory, actor, "attendance.manage", { teamId, memberId });
    const member = await prisma.guildMember.findUniqueOrThrow({ where: { id: memberId }, select: { personId: true } });
    return { personId: member.personId, memberId };
  }
  const teamMemberId = asUuid(input.teamMemberId);
  await authorize(directory, actor, "attendance.manage", { teamId, teamMemberId });
  const place = await prisma.teamMember.findUnique({ where: { id: teamMemberId }, select: { personId: true, teamId: true } });
  if (!place || place.teamId !== teamId) throw new AttendanceRefused("not_on_team");
  return { personId: place.personId, teamMemberId };
}

async function changeInTx(tx: Tx, locked: LockedNight, who: Who, wanted: boolean | "toggle", byOfficer: boolean): Promise<{ result: AttendanceResult; entry: AuditEntry }> {
  const { team, night } = locked;
  const id = night.id;
  // Call-outs belong to raid nights; off-night raids are signed up for.
  if (night.kind !== "MANDATORY") throw new AttendanceRefused("off_night");
  const place = await placeOf(tx, team.id, who.personId);
  if (!place || (who.teamMemberId && place.id !== who.teamMemberId)) throw new AttendanceRefused("not_on_team");
  if (byOfficer && night.startsAt <= new Date() && !(await coveredStart(tx, place.id, night.startsAt))) throw new AttendanceRefused("joined_since");
  const live = await tx.callOut.findFirst({ where: { raidNightId: id, teamMemberId: place.id, endedAt: null } });
  const out = wanted === "toggle" ? !live : wanted;
  const result = (changed: boolean): AttendanceResult => ({ nightId: id, teamId: team.id, teamName: team.name, startsAt: night.startsAt, out, changed });
  if (Boolean(live) === out) throw new NothingToChange(result(false));
  if (!byOfficer && night.startsAt <= new Date()) throw new AttendanceRefused("started");
  // Coming back in is always allowed; calling out needs something to miss.
  if (out && night.cancelledAt) throw new AttendanceRefused("cancelled");
  if (out && !nightHolds(night)) throw new AttendanceRefused("no_raids");
  const by = byOfficer ? { byOfficer: true } : undefined;
  if (out) {
    const row = await tx.callOut.create({ data: { guildId: team.guildId, teamId: team.id, raidNightId: id, teamMemberId: place.id, personId: who.personId } });
    // A call-out takes the place of an attendance mark, and of a sign-up
    // from before they joined, so they aren't coming again if they leave the team.
    await clearMarkInTx(tx, id, who.personId);
    const up = await liveSignUp(tx, id, who.personId);
    if (up) await endSignUp(tx, up.id);
    return { result: result(true), entry: { action: "attendance.out", guildId: team.guildId, teamId: team.id, subjectIds: [who.personId], targetIds: [id, row.id, ...(up ? [up.id] : [])], change: by } };
  }
  await tx.callOut.update({ where: { id: live!.id }, data: { endedAt: new Date() } });
  return { result: result(true), entry: { action: "attendance.in", guildId: team.guildId, teamId: team.id, subjectIds: [who.personId], targetIds: [id, live!.id], change: by } };
}

export interface SignUpResult {
  nightId: string;
  teamId: string;
  teamName: string;
  startsAt: Date;
  signedUp: boolean;
  /** False when they were already in that state (no audit row). */
  changed: boolean;
  /** They're a Freelancer signing up for a Mandatory night, so they wait on the bench. */
  bench: boolean;
}

/**
 * Signs the actor up for a night (on true) or cancels it (false). A Raider
 * or Trial of the team signs up for its Optional nights; a Freelancer for
 * any night of any team in the guild (signup.own), until it starts. A
 * cancelled night or one with no raids can't be signed up for, but a sign-up
 * can always be cancelled before it starts.
 */
export async function setSignUp(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; on: boolean | "toggle" }): Promise<SignUpResult> {
  const id = asUuid(input.raidNightId);
  const teamId = await teamOfNight(id);
  const person = actingPerson(actor);
  await authorize(directory, actor, "signup.own", { teamId });
  if (!person) throw new AttendanceRefused("not_on_team");
  return audited(actor, async (tx) => changeSignUpInTx(tx, await lockNight(tx, id, teamId, person.id), { personId: person.id }, input.on === "toggle" ? "toggle" : input.on === true, false));
}

/**
 * An officer signs someone up for a night or takes them off
 * (attendance.manage on its team), even after it starts: they're fixing
 * the record. Someone on the team is named by their place, a Freelancer by
 * their membership. The audit row names the officer as actor and the person
 * as subject.
 */
export async function setSignUpFor(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; teamMemberId?: unknown; memberId?: unknown; on: boolean }): Promise<SignUpResult> {
  const id = asUuid(input.raidNightId);
  const teamId = await teamOfNight(id);
  const who = await whoFor(directory, actor, teamId, input);
  return audited(actor, async (tx) => changeSignUpInTx(tx, await lockNight(tx, id, teamId, who.personId), who, input.on === true, true));
}

/** Bench and Remove can be undone, and neither may quietly lose a No-show: the officer changes that first. */
async function mustNotBeMarked(tx: Tx, raidNightId: string, personId: string): Promise<void> {
  if ((await tx.nightMark.count({ where: { raidNightId, personId } })) > 0) throw new AttendanceRefused("marked_no_show");
}

async function changeSignUpInTx(tx: Tx, locked: LockedNight, who: Who, wanted: boolean | "toggle", byOfficer: boolean): Promise<{ result: SignUpResult; entry: AuditEntry }> {
  const { team, night } = locked;
  const id = night.id;
  const place = who.memberId ? null : await placeOf(tx, team.id, who.personId);
  if (who.teamMemberId && place?.id !== who.teamMemberId) throw new AttendanceRefused("not_on_team");
  if (place) {
    if (night.kind !== "OFF_NIGHT") throw new AttendanceRefused("mandatory");
    if (!(await stillMember(tx, team.guildId, who.personId))) throw new AttendanceRefused("not_on_team");
  }
  const live = await liveSignUp(tx, id, who.personId);
  const on = wanted === "toggle" ? !live : wanted;
  // Someone who has joined another team since can still cancel theirs for a night to come.
  const cancelling = !on && live !== null && night.startsAt > new Date();
  if (!place && !cancelling) await mustBeFreelancer(tx, locked, who.personId, byOfficer);
  const result = (changed: boolean): SignUpResult => ({ nightId: id, teamId: team.id, teamName: team.name, startsAt: night.startsAt, signedUp: on, changed, bench: !place && night.kind === "MANDATORY" });
  if (Boolean(live) === on) throw new NothingToChange(result(false));
  if (!byOfficer && night.startsAt <= new Date()) throw new AttendanceRefused("started");
  if (on && night.cancelledAt) throw new AttendanceRefused("cancelled");
  if (on && !nightHolds(night)) throw new AttendanceRefused("no_raids");
  const by = byOfficer ? { byOfficer: true } : undefined;
  if (on) {
    const row = await tx.signUp.create({ data: { guildId: team.guildId, teamId: team.id, raidNightId: id, personId: who.personId } });
    return { result: result(true), entry: { action: "signup.on", guildId: team.guildId, teamId: team.id, subjectIds: [who.personId], targetIds: [id, row.id], change: by } };
  }
  await mustNotBeMarked(tx, id, who.personId);
  await endSignUp(tx, live!.id);
  return { result: result(true), entry: { action: "signup.off", guildId: team.guildId, teamId: team.id, subjectIds: [who.personId], targetIds: [id, live!.id], change: by } };
}

/**
 * The schedule post's I'm in and Call out, whoever presses them: a Raider or
 * Trial comes back in or calls out, a Freelancer signs up or cancels.
 * Which one is decided here under the locks, never from an earlier read.
 */
export async function answerNight(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; coming: boolean }): Promise<{ kind: "attendance"; result: AttendanceResult } | { kind: "signup"; result: SignUpResult }> {
  const id = asUuid(input.raidNightId);
  const teamId = await teamOfNight(id);
  const person = actingPerson(actor);
  // The wider of the two rules; a call-out also needs the place read below, which is what callout.own checks.
  await authorize(directory, actor, "signup.own", { teamId });
  if (!person) throw new AttendanceRefused("not_on_team");
  type Answer = Awaited<ReturnType<typeof answerNight>>;
  const who = { personId: person.id };
  return audited<Answer>(actor, async (tx) => {
    const locked = await lockNight(tx, id, teamId, person.id);
    // An old button on a night that's Optional now: say so, whoever pressed it.
    if (locked.night.kind !== "MANDATORY") throw new AttendanceRefused("off_night");
    if (await placeOf(tx, teamId, person.id)) {
      const { result, entry } = await unchanged("attendance", changeInTx(tx, locked, who, !input.coming, false));
      return { result: { kind: "attendance", result }, entry };
    }
    const { result, entry } = await unchanged("signup", changeSignUpInTx(tx, locked, who, input.coming, false));
    return { result: { kind: "signup", result }, entry };
  });
}

/** Nothing to change, told apart by which kind of answer it was. */
async function unchanged<T>(kind: "attendance" | "signup", change: Promise<T>): Promise<T> {
  try {
    return await change;
  } catch (err) {
    throw err instanceof NothingToChange ? new NothingToChange({ kind, result: err.value }) : err;
  }
}

export interface BringInResult {
  nightId: string;
  memberId: string;
  in: boolean;
  changed: boolean;
}

/**
 * An officer brings a signed-up Freelancer in from the bench of a Mandatory
 * night, or sends them back (attendance.manage), for the whole night. Also
 * after it starts, to fix the record. Going back clears a no-show.
 */
export async function setBroughtIn(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; memberId: unknown; in: boolean }): Promise<BringInResult> {
  const id = asUuid(input.raidNightId);
  const teamId = await teamOfNight(id);
  const who = await whoFor(directory, actor, teamId, { memberId: input.memberId ?? null });
  const bringIn = input.in === true;
  return audited(actor, async (tx) => {
    const locked = await lockNight(tx, id, teamId, who.personId);
    const { team, night } = locked;
    if (night.kind !== "MANDATORY") throw new AttendanceRefused("no_bench");
    if (night.cancelledAt) throw new AttendanceRefused("cancelled");
    if (!nightHolds(night)) throw new AttendanceRefused("no_raids");
    await mustBeFreelancer(tx, locked, who.personId, true);
    const live = await liveSignUp(tx, id, who.personId);
    if (!live) throw new AttendanceRefused("not_signed_up");
    const result = (changed: boolean): BringInResult => ({ nightId: id, memberId: who.memberId!, in: bringIn, changed });
    if ((live.broughtInAt !== null) === bringIn) throw new NothingToChange(result(false));
    if (!bringIn) await mustNotBeMarked(tx, id, who.personId);
    await tx.signUp.update({ where: { id: live.id }, data: bringIn ? { broughtInAt: new Date(), broughtInById: actingPerson(actor)!.id } : { broughtInAt: null, broughtInById: null } });
    // No message goes to them yet: the owner wants one when an officer publishes a lineup.
    return { result: result(true), entry: { action: bringIn ? "signup.bringIn" : "signup.bench", guildId: team.guildId, teamId: team.id, subjectIds: [who.personId], targetIds: [id, live.id] } };
  });
}

/**
 * Someone placed on a team is in for its nights by their place, so being
 * brought in no longer counts on nights still to come. Without this, taking
 * them off the team later would leave them in with no officer choosing them.
 * With the person's lock held (every way onto a team).
 */
export async function clearBroughtInInTx(tx: Tx, guildId: string, personId: string, now: Date): Promise<void> {
  await tx.signUp.updateMany({ where: { guildId, personId, endedAt: null, broughtInAt: { not: null }, night: { startsAt: { gt: now } } }, data: { broughtInAt: null, broughtInById: null } });
}

/** Ends someone's sign-ups for nights still to come, as they leave the guild (the person's lock held). Started ones stay as history. */
export async function endComingSignUpsInTx(tx: Tx, where: { guildId?: string; personId: string | { in: string[] } }, now: Date): Promise<number> {
  const { count } = await tx.signUp.updateMany({ where: { ...where, endedAt: null, night: { startsAt: { gt: now } } }, data: { endedAt: now, broughtInAt: null, broughtInById: null } });
  return count;
}

export interface MyNight {
  id: string;
  startsAt: Date;
  weekly: boolean;
  cancelled: boolean;
  raids: { instance: string; size: number; title: string | null; number: number | null; cancelled: boolean }[];
  out: boolean;
}

export interface MyTeam {
  teamId: string;
  teamName: string;
  timezone: string;
  /** FREE_LANCER: they sign up for either kind of night, and never call out. */
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  /** Coming Mandatory nights: `out` for the team's own, `signedUp` and `broughtIn` for a Freelancer. */
  nights: (MyNight & { signedUp: boolean; broughtIn: boolean })[];
  /** Coming off-night raids, opt-in, with whether they're signed up (My attendance in Discord). */
  offNights: (MyNight & { signedUp: boolean })[];
}

/** How many nights the personal view lists per team. */
export const MY_NIGHTS_MAX = 25;

/**
 * The actor's own coming nights in the server's guilds, soonest first: for
 * each team where they're a Raider or Trial, and, in a guild where they're a
 * Freelancer, every live team's (signup.own on each).
 */
export async function myAttendance(directory: MemberDirectory, actor: Actor, input: { serverId: string; teamId?: unknown }): Promise<MyTeam[]> {
  const person = actingPerson(actor);
  if (!person) return [];
  const teams = await prisma.team.findMany({
    where: { removedAt: null, guild: { serverId: input.serverId, members: { some: { personId: person.id, status: "APPROVED" } } }, ...(input.teamId !== undefined ? { id: asUuid(input.teamId) } : {}) },
    include: { guild: { select: { timezone: true } }, members: { where: { personId: person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] } }, select: { id: true, type: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const now = new Date();
  const out: MyTeam[] = [];
  for (const team of teams) {
    const place = team.members[0];
    if (!place && !(await freelancerCheck(prisma, team.guildId, [person.id]))(person.id)) continue;
    if (!(await checkAccess(directory, actor, "signup.own", { teamId: team.id }))) continue;
    const read = (kind: "MANDATORY" | "OFF_NIGHT") =>
      prisma.raidNight.findMany({
        where: { teamId: team.id, removedAt: null, kind, startsAt: { gt: now } },
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        take: MY_NIGHTS_MAX,
        include: {
          raids: { where: { removedAt: null }, orderBy: RAID_ORDER },
          callOuts: { where: { personId: person.id, endedAt: null }, select: { teamMemberId: true } },
          signUps: { where: { personId: person.id, endedAt: null }, select: { broughtInAt: true } },
        },
      });
    const [nights, offNights] = await Promise.all([read("MANDATORY"), read("OFF_NIGHT")]);
    const shape = (n: (typeof nights)[number]) => ({
      id: n.id,
      startsAt: n.startsAt,
      weekly: n.teamNightId !== null,
      cancelled: n.cancelledAt !== null,
      raids: n.raids.map((r) => ({ instance: r.instance, size: r.size, title: r.title, number: r.number, cancelled: raidOff(r, n) })),
    });
    out.push({
      teamId: team.id,
      teamName: team.name,
      timezone: team.guild.timezone,
      type: (place?.type ?? "FREE_LANCER") as MyTeam["type"],
      nights: nights.map((n) => ({
        ...shape(n),
        out: !!place && n.callOuts.some((c) => c.teamMemberId === place.id),
        signedUp: !place && n.signUps.length > 0,
        broughtIn: !place && n.signUps.some((u) => u.broughtInAt !== null),
      })),
      offNights: offNights.map((n) => ({ ...shape(n), weekly: false, out: false, signedUp: n.signUps.length > 0 })),
    });
  }
  return out;
}
