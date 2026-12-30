import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { audited, NothingToChange } from "./teams.js";
import { lockTeamShare, weekStartOf } from "./raidNights.js";
import { DateTime } from "luxon";
import type { NightMarkKind } from "./generated/prisma/client.js";
import { satNights, sitCards } from "./lineups.js";

// Piece 8, After the night: once a raid night has started, an officer
// (attendance.manage) marks the exceptions among those who were in (not
// called out): No-show, or Excused (told an officer late; counts like a
// call-out). Was there is the default and stores nothing, so a normal night
// needs no taps. Each mark is one audited change; its Undo sets the mark it
// names. Officers only: nothing here is ever sent to a Raider, even about
// themselves. Forget me deletes them.
//
// The attendance card (the design spec's My character and player pages)
// sums a place's last four lockout weeks and its whole time on the team.
// Each night held (mandatory, not cancelled, with a raid that isn't, and
// started) shows one state, in this order: no-show, excused, called out,
// sat (in, with a published lineup, placed in none of its raids), there.
// Showed up counts there and sat; Sat out counts instances (lineups.ts).

export type Mark = "THERE" | NightMarkKind;
export const MARKS: readonly Mark[] = ["THERE", "NO_SHOW", "EXCUSED"];

export const MARK_REFUSALS = {
  not_found: "That raid night doesn't exist any more.",
  not_started: "That night hasn't started yet, so there's nothing to mark.",
  off_night: "Off-night raids never count for attendance, so there's nothing to mark.",
  cancelled: "That night is cancelled, so there's nothing to mark.",
  no_raids: "That night had no raids, so nobody was expected.",
  called_out: "They called out of that night, so there's nothing to mark.",
  not_on_team: "They're not a Raider or Trial on that team.",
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
  teamMemberId: string;
  mark: Mark;
  /** The mark before this change, for Undo. */
  before: Mark;
  changed: boolean;
}

/** A night's marks by place (officers: callers check attendance.manage). */
export async function marksOf(raidNightId: string): Promise<Record<string, NightMarkKind>> {
  const rows = await prisma.nightMark.findMany({ where: { raidNightId }, select: { teamMemberId: true, mark: true } });
  return Object.fromEntries(rows.map((r) => [r.teamMemberId, r.mark]));
}

/** Marks someone who was in a started raid night as there, a no-show or excused (attendance.manage on its team). */
export async function setNightMark(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; teamMemberId: unknown; mark: unknown }): Promise<MarkResult> {
  const id = asUuid(input.raidNightId);
  const teamMemberId = asUuid(input.teamMemberId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new MarkRefused("not_found");
  await authorize(directory, actor, "attendance.manage", { teamId: found.teamId, teamMemberId });
  if (typeof input.mark !== "string" || !MARKS.includes(input.mark as Mark)) throw new MarkRefused("bad_mark");
  const mark = input.mark as Mark;
  const place = await prisma.teamMember.findUnique({ where: { id: teamMemberId }, select: { personId: true, teamId: true, type: true } });
  if (!place || place.teamId !== found.teamId || place.type === "FREE_LANCER") throw new MarkRefused("not_on_team");
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, found.teamId);
    await lockPersonCharacters(tx, place.personId);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "RaidNight" WHERE "id" = ${id}::uuid FOR SHARE`;
    if (rows.length === 0) throw new MarkRefused("not_found");
    const night = await tx.raidNight.findUniqueOrThrow({ where: { id }, include: { raids: { where: { removedAt: null, cancelledAt: null }, select: { id: true } } } });
    if (night.removedAt) throw new MarkRefused("not_found");
    if (night.kind !== "MANDATORY") throw new MarkRefused("off_night");
    if (night.startsAt > new Date()) throw new MarkRefused("not_started");
    if (night.cancelledAt) throw new MarkRefused("cancelled");
    if (night.raids.length === 0) throw new MarkRefused("no_raids");
    const out = await tx.callOut.findFirst({ where: { raidNightId: id, teamMemberId, endedAt: null }, select: { id: true } });
    if (out) throw new MarkRefused("called_out");
    const live = await tx.nightMark.findUnique({ where: { raidNightId_teamMemberId: { raidNightId: id, teamMemberId } } });
    const before: Mark = live?.mark ?? "THERE";
    const result = (changed: boolean): MarkResult => ({ nightId: id, teamMemberId, mark, before, changed });
    if (before === mark) throw new NothingToChange(result(false));
    const markedById = actor.kind === "person" ? actor.person.id : null;
    if (mark === "THERE") await tx.nightMark.delete({ where: { id: live!.id } });
    else if (live) await tx.nightMark.update({ where: { id: live.id }, data: { mark, markedById } });
    else await tx.nightMark.create({ data: { guildId: team.guildId, teamId: team.id, raidNightId: id, teamMemberId, personId: place.personId, mark, markedById } });
    return {
      result: result(true),
      entry: { action: "attendance.mark", guildId: team.guildId, teamId: team.id, subjectIds: [place.personId], targetIds: [id, teamMemberId], change: { from: before, to: mark } },
    };
  });
}

/** Ends a place's mark on a night when it's called out, so a mark never hides behind a call-out. */
export async function clearMarkInTx(tx: Tx, raidNightId: string, teamMemberId: string): Promise<void> {
  await tx.nightMark.deleteMany({ where: { raidNightId, teamMemberId } });
}

export type NightState = "THERE" | "SAT" | "CALLED_OUT" | "NO_SHOW" | "EXCUSED";

export interface AttendanceCard {
  /** The last four lockout weeks' raid nights held, oldest first. */
  nights: { id: string; startsAt: Date; state: NightState }[];
  there: number;
  calledOut: number;
  noShows: number;
  excused: number;
  /** Nights they were in but placed in no raid. */
  sat: number;
  /** Instances sat out in the window (an instance where they were in but placed in none of its raids). */
  sits: number;
  /** (there + sat) ÷ nights held, as a whole percent; null with none held. */
  showedUp: number | null;
  /** Since they were placed on the team. */
  since: { from: Date; nights: number; showedUp: number | null };
}

export const CARD_WEEKS = 4;

const pct = (there: number, of: number) => (of === 0 ? null : Math.round((there / of) * 100));

/** A place's attendance card. Callers check attendance.manage on its team first: it's officers only. */
export async function attendanceCard(teamMemberId: string, now = new Date()): Promise<AttendanceCard | null> {
  const place = await prisma.teamMember.findUnique({
    where: { id: teamMemberId },
    select: { id: true, teamId: true, type: true, addedAt: true, endedAt: true, team: { select: { guild: true } } },
  });
  if (!place || place.type === "FREE_LANCER") return null;
  const until = place.endedAt && place.endedAt < now ? place.endedAt : now;
  const held = await prisma.raidNight.findMany({
    where: {
      teamId: place.teamId,
      removedAt: null,
      cancelledAt: null,
      kind: "MANDATORY",
      startsAt: { gte: place.addedAt, lte: until },
      raids: { some: { removedAt: null, cancelledAt: null } },
    },
    select: { id: true, startsAt: true, weekStart: true },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const ids = held.map((n) => n.id);
  const [outs, marks] = await Promise.all([
    prisma.callOut.findMany({ where: { teamMemberId, endedAt: null, raidNightId: { in: ids } }, select: { raidNightId: true } }),
    prisma.nightMark.findMany({ where: { teamMemberId, raidNightId: { in: ids } }, select: { raidNightId: true, mark: true } }),
  ]);
  const out = new Set(outs.map((o) => o.raidNightId));
  const mark = new Map(marks.map((m) => [m.raidNightId, m.mark]));
  const sat = await satNights(teamMemberId, ids);
  const stateOf = (nightId: string): NightState => mark.get(nightId) ?? (out.has(nightId) ? "CALLED_OUT" : sat.has(nightId) ? "SAT" : "THERE");
  const from = DateTime.fromJSDate(weekStartOf(place.team.guild, now)).minus({ weeks: CARD_WEEKS - 1 }).toJSDate();
  const nights = held.filter((n) => n.weekStart >= from).map((n) => ({ id: n.id, startsAt: n.startsAt, state: stateOf(n.id) }));
  const count = (s: NightState) => nights.filter((n) => n.state === s).length;
  const thereSince = held.filter((n) => stateOf(n.id) === "THERE" || stateOf(n.id) === "SAT").length;
  const sits = (await sitCards(place.teamId, [place.id], now)).get(place.id)?.sat ?? 0;
  return {
    nights,
    there: count("THERE"),
    calledOut: count("CALLED_OUT"),
    noShows: count("NO_SHOW"),
    excused: count("EXCUSED"),
    sat: count("SAT"),
    sits,
    showedUp: pct(count("THERE") + count("SAT"), nights.length),
    since: { from: place.addedAt, nights: held.length, showedUp: pct(thereSince, held.length) },
  };
}
