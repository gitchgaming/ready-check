import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { audited, NothingToChange } from "./teams.js";
import { HOLDS_INCLUDE, nightHolds } from "./raidState.js";
import { lockTeamShare, weekStartOf } from "./raidNights.js";
import { coveredStart, freelancerCheck } from "./nightRoster.js";
import { countedSignUpNoShows, inStartLineup } from "./countedNoShows.js";
import { DateTime } from "luxon";
import type { Guild, NightKind, NightMarkKind } from "./generated/prisma/client.js";

// Piece 8, Take attendance on the Night page: once a raid night has started, an officer
// (attendance.manage) marks the exceptions among those who were in (not
// called out): No-show, or Excused (told an officer late; counts like a
// call-out). Was there is the default and stores nothing, so a normal night
// needs no taps. Each mark is one audited change; its Undo sets the mark it
// names. Only officers set them; they're the guild's to see (the owner,
// 2027-01-02), and who set one (markedById) never leaves core. Forget me
// deletes them.
//
// Someone who signed up can be marked too: anyone on an Optional night, and
// on a Mandatory one a Freelancer an officer brought in; Excused only if they
// were in the published lineup at the start (inStartLineup). That mark has no place. It counts for attendance only when they were put
// in the lineup that night (countedNoShows.ts, owner 2027-01-01); it shows on
// the person (signUpCard) either way.
//
// The attendance card (the design spec's My character and player pages)
// sums a place's last four lockout weeks and its whole time on the team.
// Each night held (mandatory, not cancelled, started, and with a raid that
// was on or ran that night) shows one state, in this order: no-show, excused, called out,
// there. An Optional night of the team shows only as a counted no-show
// (countedNoShows.ts): coming to one never makes up for a missed raid night. Sat out needs published lineups, so it waits for the lineup
// builder rather than showing a zero.

export type Mark = "THERE" | NightMarkKind;
export const MARKS: readonly Mark[] = ["THERE", "NO_SHOW", "EXCUSED"];

export const MARK_REFUSALS = {
  not_found: "That raid night doesn't exist any more.",
  not_started: "That night hasn't started yet, so there's nothing to mark.",
  not_in_lineup: "Only someone in the published lineup can be excused from a raid they signed up for.",
  not_signed_up: "They weren't signed up for that night, so there's nothing to mark.",
  on_bench: "They were on the bench that night, so there's nothing to mark.",
  not_freelancer: "They were on the team that night. Mark their own row.",
  cancelled: "That night is cancelled, so there's nothing to mark.",
  no_raids: "That night had no raids, so nobody was expected.",
  called_out: "They called out of that night, so there's nothing to mark.",
  not_on_team: "They're not a Raider or Trial on that team.",
  joined_since: "They joined the team after that night started.",
  bad_mark: "Pick Was there, No-show or Excused.",
} as const;
export type MarkRefusalCode = keyof typeof MARK_REFUSALS;

export class MarkRefused extends Error {
  constructor(readonly code: MarkRefusalCode) {
    super(MARK_REFUSALS[code]);
    this.name = "MarkRefused";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000");

export interface MarkResult {
  nightId: string;
  /** The row marked: the place, or a Freelancer's membership. */
  id: string;
  mark: Mark;
  /** The mark before this change, for Undo. */
  before: Mark;
  changed: boolean;
}

/** A night's marks by person (officers: callers check attendance.manage). */
export async function marksOf(raidNightId: string): Promise<Map<string, NightMarkKind>> {
  const rows = await prisma.nightMark.findMany({ where: { raidNightId }, select: { personId: true, mark: true } });
  return new Map(rows.map((r) => [r.personId, r.mark]));
}

/**
 * Marks someone who was in a started night (attendance.manage on its team):
 * a Raider or Trial by their place, a Freelancer by their membership.
 */
export async function setNightMark(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; teamMemberId?: unknown; memberId?: unknown; mark: unknown }): Promise<MarkResult> {
  const id = asUuid(input.raidNightId);
  const freelancer = input.memberId !== undefined;
  const rowId = asUuid(freelancer ? input.memberId : input.teamMemberId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new MarkRefused("not_found");
  await authorize(directory, actor, "attendance.manage", { teamId: found.teamId, ...(freelancer ? { memberId: rowId } : { teamMemberId: rowId }) });
  if (typeof input.mark !== "string" || !MARKS.includes(input.mark as Mark)) throw new MarkRefused("bad_mark");
  const mark = input.mark as Mark;
  let personId: string;
  if (freelancer) personId = (await prisma.guildMember.findUniqueOrThrow({ where: { id: rowId }, select: { personId: true } })).personId;
  else {
    const place = await prisma.teamMember.findUnique({ where: { id: rowId }, select: { personId: true, teamId: true, type: true } });
    if (!place || place.teamId !== found.teamId || place.type === "FREE_LANCER") throw new MarkRefused("not_on_team");
    personId = place.personId;
  }
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, found.teamId);
    await lockPersonCharacters(tx, personId);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "RaidNight" WHERE "id" = ${id}::uuid FOR SHARE`;
    if (rows.length === 0) throw new MarkRefused("not_found");
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id }, include: HOLDS_INCLUDE });
    if (night.removedAt) throw new MarkRefused("not_found");
    if (night.startsAt > new Date()) throw new MarkRefused("not_started");
    if (night.cancelledAt) throw new MarkRefused("cancelled");
    if (!nightHolds(night)) throw new MarkRefused("no_raids");
    // On an Optional night, and for a Freelancer, the mark is on their sign-up.
    const onSignUp = freelancer || night.kind === "OFF_NIGHT";
    if (onSignUp) {
      if (freelancer && !(await freelancerCheck(tx, team.guildId, [personId]))(personId, night.startsAt)) throw new MarkRefused("not_freelancer");
      const up = await tx.signUp.findFirst({ where: { raidNightId: id, personId, endedAt: null }, select: { broughtInAt: true } });
      if (!up) throw new MarkRefused("not_signed_up");
      if (night.kind === "MANDATORY" && !up.broughtInAt) throw new MarkRefused("on_bench");
      // Excused only for someone in the lineup as it stood at the start (owner, 2027-01-02).
      if (mark === "EXCUSED" && !(await inStartLineup(tx, id, personId))) throw new MarkRefused("not_in_lineup");
    } else {
      if (!(await coveredStart(tx, rowId, night.startsAt))) throw new MarkRefused("joined_since");
      const out = await tx.callOut.findFirst({ where: { raidNightId: id, teamMemberId: rowId, endedAt: null }, select: { id: true } });
      if (out) throw new MarkRefused("called_out");
    }
    const live = await tx.nightMark.findUnique({ where: { raidNightId_personId: { raidNightId: id, personId } } });
    const before: Mark = live?.mark ?? "THERE";
    const result = (changed: boolean): MarkResult => ({ nightId: id, id: rowId, mark, before, changed });
    if (before === mark) throw new NothingToChange(result(false));
    const markedById = actor.kind === "person" ? actor.person.id : null;
    const teamMemberId = onSignUp ? null : rowId;
    if (mark === "THERE") await tx.nightMark.delete({ where: { id: live!.id } });
    else if (live) await tx.nightMark.update({ where: { id: live.id }, data: { mark, markedById, teamMemberId } });
    else await tx.nightMark.create({ data: { guildId: team.guildId, teamId: team.id, raidNightId: id, teamMemberId, personId, mark, markedById } });
    return {
      result: result(true),
      entry: { action: "attendance.mark", guildId: team.guildId, teamId: team.id, subjectIds: [personId], targetIds: [id, rowId], change: { from: before, to: mark } },
    };
  });
}

/** Ends someone's mark on a night when they're called out of it (taking a sign-up off, or benching, refuses someone marked), so a mark never hides behind one. */
export async function clearMarkInTx(tx: Tx, raidNightId: string, personId: string): Promise<void> {
  await tx.nightMark.deleteMany({ where: { raidNightId, personId } });
}

export type NightState = "THERE" | "CALLED_OUT" | "NO_SHOW" | "EXCUSED";

export interface AttendanceCard {
  /** The last four lockout weeks' raid nights held, oldest first. */
  nights: { id: string; startsAt: Date; kind: NightKind; state: NightState }[];
  there: number;
  calledOut: number;
  noShows: number;
  excused: number;
  /** there ÷ nights held, as a whole percent; null with none held. */
  showedUp: number | null;
  /** Since they were placed on the team. */
  since: { from: Date; nights: number; showedUp: number | null };
}

export const CARD_WEEKS = 4;

const pct = (there: number, of: number) => (of === 0 ? null : Math.round((there / of) * 100));

/** At most this many earlier places a card follows back (a Reinstate each): far more than any guild needs. */
const CARD_CHAIN_MAX = 20;

/**
 * A place's attendance card: the guild's to see (the owner, 2027-01-02). The player page reads it for officers and
 * My character for the person themselves.
 * A place that Reinstate started carries on from the one the archive ended
 * (continuesId, archive.ts): the card reads each of them over its own time on
 * the team, so the nights they were away count neither as there nor missed.
 */
export async function attendanceCard(teamMemberId: string, now = new Date()): Promise<AttendanceCard | null> {
  const place = await prisma.teamMember.findUnique({
    where: { id: teamMemberId },
    select: { id: true, teamId: true, personId: true, type: true, addedAt: true, endedAt: true, continuesId: true, team: { select: { guild: true } } },
  });
  if (!place || place.type === "FREE_LANCER") return null;
  // This place, then the ones it carries on from, each over its own stretch.
  const spans: { id: string; from: Date; until: Date }[] = [];
  let at: { id: string; teamId: string; personId: string; addedAt: Date; endedAt: Date | null; continuesId: string | null } | null = place;
  while (at && spans.length < CARD_CHAIN_MAX && !spans.some((s) => s.id === at!.id)) {
    spans.push({ id: at.id, from: at.addedAt, until: at.endedAt && at.endedAt < now ? at.endedAt : now });
    at = at.continuesId
      ? await prisma.teamMember.findFirst({
          where: { id: at.continuesId, teamId: place.teamId, personId: place.personId },
          select: { id: true, teamId: true, personId: true, addedAt: true, endedAt: true, continuesId: true },
        })
      : null;
  }
  const past = await prisma.raidNight.findMany({
    where: {
      teamId: place.teamId,
      removedAt: null,
      cancelledAt: null,
      kind: "MANDATORY",
      OR: spans.map((s) => ({ startsAt: { gte: s.from, lte: s.until } })),
    },
    select: { id: true, startsAt: true, weekStart: true, kind: true, ...HOLDS_INCLUDE },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  // Reads the runs too: a night whose raids all moved on afterwards was still held.
  const held = past.filter(nightHolds);
  const ids = held.map((n) => n.id);
  // Each night is read against the place that was on the team then.
  const placeOn = new Map(held.map((n) => [n.id, spans.find((s) => n.startsAt >= s.from && n.startsAt <= s.until)!.id]));
  const placeIds = spans.map((s) => s.id);
  const [outs, marks] = await Promise.all([
    prisma.callOut.findMany({ where: { teamMemberId: { in: placeIds }, endedAt: null, raidNightId: { in: ids } }, select: { raidNightId: true, teamMemberId: true } }),
    prisma.nightMark.findMany({ where: { teamMemberId: { in: placeIds }, raidNightId: { in: ids } }, select: { raidNightId: true, teamMemberId: true, mark: true } }),
  ]);
  const out = new Set(outs.filter((o) => placeOn.get(o.raidNightId) === o.teamMemberId).map((o) => o.raidNightId));
  const mark = new Map(marks.filter((m) => placeOn.get(m.raidNightId) === m.teamMemberId).map((m) => [m.raidNightId, m.mark]));
  const stateOf = (nightId: string): NightState => mark.get(nightId) ?? (out.has(nightId) ? "CALLED_OUT" : "THERE");
  // The team's Optional nights add only their counted no-shows, each in a stretch on the team.
  const optional = (await countedSignUpNoShows({ teamId: place.teamId, personIds: [place.personId], now })).filter(
    (n) => n.kind === "OFF_NIGHT" && spans.some((s) => n.startsAt >= s.from && n.startsAt <= s.until),
  );
  const all = [
    ...held.map((n) => ({ id: n.id, startsAt: n.startsAt, weekStart: n.weekStart, kind: n.kind, state: stateOf(n.id) })),
    ...optional.map((n) => ({ id: n.raidNightId, startsAt: n.startsAt, weekStart: n.weekStart, kind: n.kind, state: "NO_SHOW" as const })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
  const from = DateTime.fromJSDate(weekStartOf(place.team.guild, now)).minus({ weeks: CARD_WEEKS - 1 }).toJSDate();
  const nights = all.filter((n) => n.weekStart >= from).map(({ id, startsAt, kind, state }) => ({ id, startsAt, kind, state }));
  const count = (s: NightState) => nights.filter((n) => n.state === s).length;
  const thereSince = all.filter((n) => n.state === "THERE").length;
  return {
    nights,
    there: count("THERE"),
    calledOut: count("CALLED_OUT"),
    noShows: count("NO_SHOW"),
    excused: count("EXCUSED"),
    showedUp: pct(count("THERE"), nights.length),
    since: { from: spans[spans.length - 1]!.from, nights: all.length, showedUp: pct(thereSince, all.length) },
  };
}

export type SignUpState = "THERE" | "NO_SHOW" | "EXCUSED" | "BENCH";

/** Someone's sign-ups over the last four lockout weeks, with no percentage: only a no-show from the lineup counts for attendance. */
export interface SignUpCard {
  /**
   * Nights held that they signed up for, oldest first. `counted` is whether a
   * no-show counts for attendance: they were put in the lineup (countedNoShows.ts).
   */
  nights: { id: string; startsAt: Date; kind: NightKind; state: SignUpState; counted: boolean }[];
  signedUp: number;
  /** Counted no-shows only. */
  noShows: number;
}

/**
 * A person's sign-ups in a guild: Optional nights, and Mandatory ones while
 * they were a Freelancer. The player page reads it, for officers.
 */
export async function signUpCard(guild: Guild, personId: string, now = new Date()): Promise<SignUpCard> {
  const from = DateTime.fromJSDate(weekStartOf(guild, now)).minus({ weeks: CARD_WEEKS - 1 }).toJSDate();
  const rows = await prisma.signUp.findMany({
    where: { guildId: guild.id, personId, endedAt: null, night: { removedAt: null, cancelledAt: null, startsAt: { lte: now }, weekStart: { gte: from } } },
    select: { broughtInAt: true, night: { select: { id: true, kind: true, startsAt: true, ...HOLDS_INCLUDE } } },
    orderBy: [{ night: { startsAt: "asc" } }, { raidNightId: "asc" }],
  });
  const free = await freelancerCheck(prisma, guild.id, [personId]);
  const held = rows.filter(({ night }) => nightHolds(night) && (night.kind === "OFF_NIGHT" || free(personId, night.startsAt)));
  const marks = await prisma.nightMark.findMany({ where: { personId, raidNightId: { in: held.map((h) => h.night.id) } }, select: { raidNightId: true, mark: true } });
  const missed = new Set(marks.filter((m) => m.mark === "NO_SHOW").map((m) => m.raidNightId));
  const excused = new Set(marks.filter((m) => m.mark === "EXCUSED").map((m) => m.raidNightId));
  const counted = new Set((await countedSignUpNoShows({ guildId: guild.id, personIds: [personId], from, now })).map((n) => n.raidNightId));
  const nights = held.map(({ night, broughtInAt }) => ({
    id: night.id,
    startsAt: night.startsAt,
    kind: night.kind,
    state: missed.has(night.id) ? ("NO_SHOW" as const) : excused.has(night.id) ? ("EXCUSED" as const) : night.kind === "MANDATORY" && !broughtInAt ? ("BENCH" as const) : ("THERE" as const),
    counted: missed.has(night.id) && counted.has(night.id),
  }));
  return { nights, signedUp: nights.length, noShows: nights.filter((n) => n.counted).length };
}
