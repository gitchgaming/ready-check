import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { actingPerson, authorize, checkAccess, mappedLevels, raidersOnSiteIn, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited } from "./teams.js";
import { lockTeamForRaids, weekStartOf } from "./raidNights.js";
import { FULL_RAID, instanceName, instanceShort, RAID_ORDER, raidNames } from "./raidInstances.js";
import { raidOff } from "./raidState.js";
import { countedAt, countedPlaces, freelancerCheck, freelancerPeople, whosIn, type RosterPerson } from "./nightRoster.js";
import type { NightKind, SpecRole, SpecSlot, WowClass } from "./generated/prisma/client.js";
import { cleanWant, storedWant } from "./lineupWants.js";

// The lineup builder: one sheet for a whole raid night. Officers
// (lineup.manage) place the night's people into each raid's groups of five,
// each spot playing the person's MS or OS, then Save draft (officers only) or
// Publish night, which copies the draft to what raiders see. A spot belongs
// to a raid on a night, so a raid that ran and continues on another night
// keeps the first night's lineup, and the next night's sheet starts from a
// copy. A spot names the person (by membership), never a character: the sheet
// shows their current main, so renames and spec changes show live.
//
// Cards: the raids of one instance share a card, as many as fit a full raid
// (40): Hyjal Summit's 20s two to a card, Barrow Deeps' 10s four. Someone has
// at most one spot per card. Cards come from the raids' order, which renumbers
// as raids come and go, so an old clash is marked on the sheet, never a
// reason to refuse the rest of a save; only a new one is refused.
//
// Spots whose person is no longer in (called out, taken off the team, not
// brought in, forgotten) stay where they are, marked in words, and never
// count. Nobody is moved by itself. The sheet stays editable after the night,
// for swaps made on the night (owner, lockout boards).

export const LINEUP_REFUSALS = {
  not_found: "That raid night doesn't exist any more.",
  cancelled: "That night is cancelled, so its lineup can't change.",
  stale: "Someone else saved this lineup since you opened it.",
  raids_changed: "The night's raids changed since the sheet was opened.",
  bad_spot: "One of those spots isn't in a raid on this night any more. Reload to see the night's raids.",
  slot_taken: "Two people are in one spot.",
  twice: "Someone has two spots on one card. A person plays once per card a night.",
  not_in: "Someone on the sheet isn't in tonight any more.",
  no_os: "Someone is set to play an OS they don't have.",
  too_many: "That's more spots than this night's raids hold.",
  bad_want: "One of the wanted specs couldn't be read. Reload and tick them again.",
  bad_request: "That lineup couldn't be read.",
} as const;
export type LineupRefusalCode = keyof typeof LINEUP_REFUSALS;

export class LineupRefused extends Error {
  constructor(
    readonly code: LineupRefusalCode,
    /** For not_in, twice and no_os: who is in the way (their names, as the sheet shows them). For stale: who saved, and when. */
    readonly detail: { names?: string[]; savedBy?: string | null; savedAt?: Date | null; version?: number } = {},
  ) {
    super(LINEUP_REFUSALS[code]);
    this.name = "LineupRefused";
  }
}

/** A Discord lineup post would go up this long before the night starts (the spec's 24 hours). */
export const POST_BEFORE_MS = 24 * 60 * 60 * 1000;
/** The selection box's attendance window, in lockout weeks (the attendance card's). */
export const SIT_WEEKS = 4;
/** The most raids a night holds is 12; twelve 40s. */
export const SPOTS_MAX = 480;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL = "00000000-0000-0000-0000-000000000000";
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id.toLowerCase() : NIL);

export type SpotSpec = SpecSlot;

export interface LineupRaid {
  id: string;
  instance: string;
  size: number;
  /** "Hyjal Summit 1", or its title. */
  name: string;
  /** "Hyjal Summit 1 (20)". */
  label: string;
  groups: number;
}

export interface LineupCard {
  /** The card's first raid: stable while its raids stay together. */
  key: string;
  instance: string;
  /** "Hyjal Summit", or with a second card of it tonight, "Hyjal Summit 1 and 2". */
  name: string;
  /** "Hyjal", or "Hyjal 1 and 2": buttons and tabs ("Take out of Hyjal"). */
  short: string;
  raidIds: string[];
}

export type PersonState =
  /** In tonight. */
  | "IN"
  /** Called out of a Mandatory night. */
  | "OUT"
  /** Not in tonight any more: off the team, not brought in or not signed up (Optional), left the guild. */
  | "GONE"
  /** Asked to be forgotten: no name. */
  | "FORGOTTEN";

export interface LineupPerson {
  /** Their membership in the guild: what spots name. */
  key: string;
  name: string | null;
  wowClass: WowClass | null;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  lead: "GUILD_LEADER" | "OFFICER" | null;
  role: SpecRole;
  spec: string | null;
  /** Their OS, whatever its role (the sheet's grey badge); null with none set. */
  offRole: SpecRole | null;
  offSpec: string | null;
  state: PersonState;
  /** OUT: when they called out. */
  outAt: Date | null;
  /** A started night's attendance mark, officers only. */
  mark: "NO_SHOW" | "EXCUSED" | null;
  /** The last SIT_WEEKS lockout weeks (officers only). satOut is null until a lineup has been published in that window. */
  attendance: { satOut: number | null; satOutLast: Date | null; noShows: number; noShowLast: Date | null; calledOut: number; held: number };
}

export interface SheetSpot {
  raidId: string;
  group: number;
  slot: number;
  key: string;
  spec: SpotSpec;
}

/** What an open spot wants (lineupWants.ts): "CLASS:Spec" entries, or ["ANY"]. Kept while someone fills the spot, and shown once it's open. */
export interface SheetWant {
  raidId: string;
  group: number;
  slot: number;
  specs: string[];
}

export type LineupState = "NEW" | "DRAFT" | "PUBLISHED" | "PUBLISHED_DRAFT";

export interface LineupSheet {
  night: { id: string; startsAt: Date; lengthMinutes: number; kind: NightKind; cancelled: boolean; started: boolean };
  guildId: string;
  teamId: string;
  teamName: string;
  timezone: string;
  raids: LineupRaid[];
  /** In the night's order (the draft's). */
  cards: LineupCard[];
  people: LineupPerson[];
  spots: SheetSpot[];
  /** What open spots want: this night's draft only (a carried raid starts with none). */
  wants: SheetWant[];
  /** Raids whose spots were copied from the night they ran on before: not saved here yet. */
  carried: string[];
  version: number;
  state: LineupState;
  savedAt: Date | null;
  savedBy: string | null;
  publishedAt: Date | null;
  publishedBy: string | null;
  /** When a Discord post would go up: 24 hours before the night. */
  postAt: Date;
  /** Whether the guild's raiders can sign in to see a published lineup. */
  raidersSee: boolean;
  /** Freelancers signed up and still on the Night page's bench (Mandatory). */
  waiting: number;
}

/**
 * The night's raids in cards: each instance's raids fill
 * a card up to a full raid before a new card of that instance starts, in the
 * night's usual order (biggest first), so the order only moves whole cards. A
 * card sits where its first raid is in the order; cards the order doesn't
 * know go last.
 */
export function lineupCards(raids: readonly LineupRaid[], order: readonly string[]): LineupCard[] {
  const at = new Map(order.map((id, i) => [id, i]));
  const cards: { instance: string; raids: LineupRaid[] }[] = [];
  const open = new Map<string, { instance: string; raids: LineupRaid[] }>();
  // Raids join cards in the night's own order, so moving a card never regroups them.
  for (const raid of raids) {
    const card = open.get(raid.instance);
    const filled = card ? card.raids.reduce((n, r) => n + r.size, 0) : 0;
    if (card && filled + raid.size <= FULL_RAID) card.raids.push(raid);
    else {
      const fresh = { instance: raid.instance, raids: [raid] };
      cards.push(fresh);
      open.set(raid.instance, fresh);
    }
  }
  const first = (c: { raids: LineupRaid[] }) => Math.min(...c.raids.map((r) => at.get(r.id) ?? Infinity));
  const natural = new Map(cards.map((c, i) => [c, i]));
  cards.sort((a, b) => first(a) - first(b) || natural.get(a)! - natural.get(b)!);
  const perInstance = new Map<string, number>();
  for (const c of cards) perInstance.set(c.instance, (perInstance.get(c.instance) ?? 0) + 1);
  return cards.map((c) => {
    const several = (perInstance.get(c.instance) ?? 0) > 1;
    const numbers = c.raids.map((r) => /\s(\d+)$/.exec(r.name)?.[1]).filter((n): n is string => !!n);
    const tail = several && numbers.length === c.raids.length ? ` ${joinAnd(numbers)}` : "";
    const name = several && !tail ? c.raids.map((r) => r.name).join(" · ") : `${instanceName(c.instance)}${tail}`;
    return { key: c.raids[0]!.id, instance: c.instance, name, short: several && !tail ? name : `${instanceShort(c.instance)}${tail}`, raidIds: c.raids.map((r) => r.id) };
  });
}

const joinAnd = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Which card each raid is on. */
const cardOf = (cards: readonly LineupCard[]) => new Map(cards.flatMap((c) => c.raidIds.map((id) => [id, c.key] as const)));

export type StoredNight = NonNullable<Awaited<ReturnType<typeof loadNight>>>;

/** A night with what its sheet and posts read (lineupPosts.ts too). */
export async function loadNight(db: Tx | typeof prisma, id: string) {
  return db.raidNight.findUnique({
    where: { id },
    include: {
      team: { include: { guild: true } },
      raids: { where: { removedAt: null }, orderBy: RAID_ORDER, select: { id: true, instance: true, size: true, title: true, number: true, cancelledAt: true, closedAt: true, satOutNightId: true } },
      runs: { select: { raidId: true, raid: { select: { id: true, instance: true, size: true, title: true, number: true, removedAt: true } } } },
      callOuts: { where: { endedAt: null }, select: { teamMemberId: true, createdAt: true } },
      signUps: { where: { endedAt: null }, select: { personId: true, broughtInAt: true } },
      lineup: true,
    },
  });
}

/** The raids a night's sheet holds: those on it that are on, and those that ran on it and moved on since (their lineup here is kept). */
export function sheetRaids(night: StoredNight): LineupRaid[] {
  const on = night.raids.filter((r) => !raidOff(r, night));
  const onIds = new Set(on.map((r) => r.id));
  const ran = night.runs.map((r) => r.raid).filter((r) => r.removedAt === null && !onIds.has(r.id));
  const all = [...on, ...ran].map((r) => ({ instance: r.instance, size: r.size, title: r.title, number: r.number, id: r.id }));
  return raidNames(all).map(({ raid, name, label }) => ({ id: raid.id, instance: raid.instance, size: raid.size, name, label, groups: Math.max(1, Math.floor(raid.size / 5)) }));
}

/** Who's in on a night, as people: everyone the sheet may list, by person, with their state. */
export async function nightPeople(night: StoredNight, extraPersonIds: readonly string[], now: Date, db: Tx | typeof prisma = prisma) {
  const started = night.startsAt <= now;
  const at = started ? night.startsAt : undefined;
  const places = await countedPlaces(night.teamId, night.guildId, at, db);
  const counted = new Map(places.map((p) => [p.teamMemberId, p.personId]));
  const free = await freelancerCheck(db, night.guildId, night.signUps.map((u) => u.personId));
  const answers = { kind: night.kind, callOuts: night.kind === "MANDATORY" ? night.callOuts : [], signUps: night.signUps };
  const who = whosIn(answers, counted, (personId) => free(personId, at));
  const mandatory = night.kind === "MANDATORY";
  const inPlaces = new Set(mandatory ? who.in : who.signedUp);
  const outPlaces = new Set(mandatory ? who.out : []);
  const inFree = new Set(mandatory ? who.broughtIn : who.freelancers);
  const byPerson = new Map<string, { person: Omit<RosterPerson, "teamMemberId" | "type"> & { type: LineupPerson["type"] }; state: PersonState; outAt: Date | null }>();
  const outAt = new Map(night.callOuts.map((c) => [c.teamMemberId, c.createdAt]));
  for (const p of places) {
    const state: PersonState = inPlaces.has(p.teamMemberId) ? "IN" : outPlaces.has(p.teamMemberId) ? "OUT" : "GONE";
    // Someone off the team who's also a Freelancer brought in shows once, as in.
    if (state === "GONE" && !extraPersonIds.includes(p.personId)) continue;
    byPerson.set(p.personId, { person: { ...p, type: p.type === "TRIAL" ? "TRIAL" : "RAIDER" }, state, outAt: state === "OUT" ? (outAt.get(p.teamMemberId) ?? null) : null });
  }
  const freeIds = [...inFree, ...extraPersonIds.filter((id) => !byPerson.has(id) && !inFree.has(id))];
  for (const f of await freelancerPeople(night.guildId, freeIds, db)) {
    if (byPerson.get(f.personId)?.state === "IN") continue;
    byPerson.set(f.personId, { person: { ...f, type: "FREE_LANCER" }, state: inFree.has(f.personId) ? "IN" : "GONE", outAt: null });
  }
  const forgotten = new Set(
    (await db.person.findMany({ where: { id: { in: [...byPerson.keys()] }, forgottenAt: { not: null } }, select: { id: true } })).map((p) => p.id),
  );
  const members = await db.guildMember.findMany({ where: { guildId: night.guildId, personId: { in: [...byPerson.keys()] } }, select: { id: true, personId: true } });
  const keyOf = new Map(members.map((m) => [m.personId, m.id]));
  return { byPerson, forgotten, keyOf, waiting: mandatory ? who.bench.length : 0 };
}

/** Each person's attendance over the last SIT_WEEKS lockout weeks: call-outs, no-shows and, from published lineups, sits. */
async function attendanceOf(night: StoredNight, personIds: readonly string[], now: Date): Promise<Map<string, LineupPerson["attendance"]>> {
  const from = DateTime.fromJSDate(weekStartOf(night.team.guild, now)).minus({ weeks: SIT_WEEKS - 1 }).toJSDate();
  const nights = await prisma.raidNight.findMany({
    where: { teamId: night.teamId, kind: "MANDATORY", removedAt: null, cancelledAt: null, weekStart: { gte: from }, startsAt: { lte: now } },
    select: {
      id: true,
      startsAt: true,
      lineup: { select: { publishedAt: true } },
      signUps: { where: { endedAt: null, broughtInAt: { not: null } }, select: { personId: true } },
      // Which raids ran there: on it and not off, or moved on after running (a RaidRun).
      raids: { where: { removedAt: null }, select: { id: true, cancelledAt: true, closedAt: true, satOutNightId: true } },
      runs: { select: { raidId: true } },
    },
    orderBy: { startsAt: "asc" },
  });
  const ids = nights.map((n) => n.id);
  const [outs, marks, spots, raids] = await Promise.all([
    prisma.callOut.findMany({ where: { raidNightId: { in: ids }, endedAt: null, personId: { in: [...personIds] } }, select: { raidNightId: true, personId: true, teamMemberId: true } }),
    prisma.nightMark.findMany({ where: { raidNightId: { in: ids }, personId: { in: [...personIds] } }, select: { raidNightId: true, personId: true, mark: true } }),
    prisma.lineupSpot.findMany({ where: { raidNightId: { in: ids }, published: true }, select: { raidNightId: true, raidId: true, personId: true } }),
    prisma.raid.findMany({ where: { teamId: night.teamId, weekStart: { gte: from } }, select: { id: true, instance: true } }),
  ]);
  const instanceOf = new Map(raids.map((r) => [r.id, r.instance]));
  const startOf = new Map(nights.map((n) => [n.id, n.startsAt]));
  const counted = await countedAt(night.teamId);
  const result = new Map<string, LineupPerson["attendance"]>(personIds.map((id) => [id, { satOut: null, satOutLast: null, noShows: 0, noShowLast: null, calledOut: 0, held: nights.length }]));
  for (const o of outs) result.get(o.personId)!.calledOut++;
  for (const m of marks) {
    if (m.mark !== "NO_SHOW") continue;
    const r = result.get(m.personId)!;
    r.noShows++;
    const at = startOf.get(m.raidNightId)!;
    if (!r.noShowLast || at > r.noShowLast) r.noShowLast = at;
  }
  // Sat out: on a held night with a published lineup, in (not called out, no mark) but in none of an instance's raids.
  const published = nights.filter((n) => n.lineup?.publishedAt);
  if (published.length > 0) for (const r of result.values()) r.satOut = 0;
  const wanted = new Set(personIds);
  for (const n of published) {
    const out = new Set(outs.filter((o) => o.raidNightId === n.id).map((o) => o.personId));
    const marked = new Set(marks.filter((m) => m.raidNightId === n.id).map((m) => m.personId));
    const present = new Set([...counted(n.startsAt).values(), ...n.signUps.map((u) => u.personId)]);
    // Only raids that ran that night count: one moved away or cancelled before it started sits nobody out.
    const ran = new Set([...n.raids.filter((r) => !raidOff(r, n)).map((r) => r.id), ...n.runs.map((r) => r.raidId)]);
    const here = spots.filter((s) => s.raidNightId === n.id && ran.has(s.raidId));
    const instances = new Set(here.map((s) => instanceOf.get(s.raidId)).filter((i): i is string => !!i));
    for (const instance of instances) {
      const placed = new Set(here.filter((s) => instanceOf.get(s.raidId) === instance).map((s) => s.personId));
      for (const personId of present) {
        if (!wanted.has(personId) || out.has(personId) || marked.has(personId) || placed.has(personId)) continue;
        const r = result.get(personId)!;
        r.satOut = (r.satOut ?? 0) + 1;
        if (!r.satOutLast || n.startsAt > r.satOutLast) r.satOutLast = n.startsAt;
      }
    }
  }
  return result;
}

/** An officer's name as the sheet shows it: their oldest character claimed in this guild; null with none or once forgotten. */
export async function nameOf(guildId: string, personId: string | null, db: Tx | typeof prisma = prisma): Promise<string | null> {
  if (!personId) return null;
  const c = await db.character.findFirst({
    where: { personId, removedAt: null, person: { forgottenAt: null }, claims: { some: { guildId } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { firstName: true },
  });
  return c?.firstName ?? null;
}

const stateOf = (lineup: StoredNight["lineup"]): LineupState =>
  !lineup || !lineup.savedAt ? "NEW" : !lineup.publishedAt ? "DRAFT" : lineup.publishedVersion === lineup.version ? "PUBLISHED" : "PUBLISHED_DRAFT";

/** A night's whole sheet, for officers (lineup.manage on its team). */
export async function lineupSheet(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown }, now = new Date()): Promise<LineupSheet> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new LineupRefused("not_found");
  await authorize(directory, actor, "lineup.manage", { teamId: found.teamId });
  const night = await loadNight(prisma, id);
  if (!night || night.removedAt || night.team.removedAt) throw new LineupRefused("not_found");
  const raids = sheetRaids(night);
  const raidIds = raids.map((r) => r.id);
  const { stored, carried: carriedSpots } = await sheetSpots(prisma, night, raidIds, now);
  const carried = [...new Set(carriedSpots.map((s) => s.raidId))];
  const all = [...stored, ...carriedSpots];
  const { byPerson, forgotten, keyOf, waiting } = await nightPeople(night, [...new Set(all.map((s) => s.personId))], now);
  const started = night.startsAt <= now;
  const wants = await wantsOf(prisma, id, raidIds.filter((r) => !carried.includes(r)), false);
  const [levels, attendance, marks, raidersSee, savedBy, publishedBy] = await Promise.all([
    mappedLevels(directory, night.guildId),
    attendanceOf(night, [...byPerson.keys()], now),
    started ? prisma.nightMark.findMany({ where: { raidNightId: id }, select: { personId: true, mark: true } }) : Promise.resolve([]),
    raidersOnSiteIn(night.guildId),
    nameOf(night.guildId, night.lineup?.savedById ?? null),
    nameOf(night.guildId, night.lineup?.publishedById ?? null),
  ]);
  const markOf = new Map(marks.map((m) => [m.personId, m.mark]));
  const people: LineupPerson[] = [...byPerson].flatMap(([personId, { person, state, outAt }]) => {
    const key = keyOf.get(personId);
    if (!key) return [];
    const gone = forgotten.has(personId);
    return [
      {
        key,
        name: gone ? null : person.name,
        wowClass: gone ? null : person.wowClass,
        type: person.type,
        lead: gone ? null : levels(person.discordId),
        role: person.role,
        spec: person.spec,
        offRole: person.offRole,
        offSpec: person.offSpec,
        state: gone ? "FORGOTTEN" : state,
        outAt,
        mark: markOf.get(personId) ?? null,
        attendance: attendance.get(personId)!,
      },
    ];
  });
  const cards = lineupCards(raids, night.lineup?.raidOrder ?? []);
  return {
    night: { id, startsAt: night.startsAt, lengthMinutes: night.lengthMinutes, kind: night.kind, cancelled: night.cancelledAt !== null, started },
    guildId: night.guildId,
    teamId: night.teamId,
    teamName: night.team.name,
    timezone: night.team.guild.timezone,
    raids,
    cards,
    people,
    spots: all.flatMap((s) => (keyOf.has(s.personId) ? [{ raidId: s.raidId, group: s.group, slot: s.slot, key: keyOf.get(s.personId)!, spec: s.spec }] : [])),
    wants,
    carried,
    version: night.lineup?.version ?? 0,
    state: stateOf(night.lineup),
    savedAt: night.lineup?.savedAt ?? null,
    savedBy,
    publishedAt: night.lineup?.publishedAt ?? null,
    publishedBy,
    postAt: new Date(night.startsAt.getTime() - POST_BEFORE_MS),
    raidersSee,
    waiting,
  };
}

/**
 * The spots a night's sheet starts from, raid by raid: this night's own draft,
 * or, where another night worked on that raid more recently, a copy of that
 * night's (`carried`, not saved here until the sheet is). The other night is
 * one it ran on before (a raid that continues: its published lineup if it had
 * one) or one that hasn't started (a raid moved here before it ran, so its
 * spots come with it). A sheet saved here with a raid on it, even empty,
 * keeps that raid as this night's from then on, until another night saves it
 * later.
 */
async function sheetSpots(db: Tx | typeof prisma, night: StoredNight, raidIds: readonly string[], now: Date) {
  const stored = await db.lineupSpot.findMany({ where: { raidNightId: night.id, raidId: { in: [...raidIds] }, published: false }, orderBy: [{ raidId: "asc" }, { group: "asc" }, { slot: "asc" }] });
  const savedHere = night.lineup?.savedAt ? new Set(night.lineup.raidOrder) : new Set<string>();
  const others = raidIds.length === 0 ? [] : await db.lineupSpot.findMany({
    where: { raidId: { in: [...raidIds] }, raidNightId: { not: night.id }, night: { removedAt: null, OR: [{ startsAt: { lt: night.startsAt } }, { startsAt: { gt: now } }] } },
    select: { raidId: true, raidNightId: true, personId: true, group: true, slot: true, spec: true, published: true, night: { select: { startsAt: true, lineup: { select: { savedAt: true } } } } },
  });
  const carried: { raidId: string; personId: string; group: number; slot: number; spec: SpecSlot }[] = [];
  const keep = new Set<string>();
  const started = night.startsAt <= now;
  const copy = (rows: typeof others) => {
    for (const x of rows) carried.push({ raidId: x.raidId, personId: x.personId, group: x.group, slot: x.slot, spec: x.spec });
  };
  // No save times decide anything: a save deletes the raid's draft on every
  // other night that hasn't started, so at most one such draft exists.
  for (const raidId of raidIds) {
    const own = savedHere.has(raidId) || stored.some((x) => x.raidId === raidId);
    const theirs = others.filter((s) => s.raidId === raidId);
    // 1. A night that has started keeps its own work.
    if (started && own) {
      keep.add(raidId);
      continue;
    }
    if (!started) {
      // 2. A draft on a night that hasn't started, this one included.
      if (stored.some((x) => x.raidId === raidId)) {
        keep.add(raidId);
        continue;
      }
      const draft = theirs.filter((x) => !x.published && x.night.startsAt > now);
      if (draft.length) {
        const from = draft[0]!.raidNightId;
        copy(draft.filter((x) => x.raidNightId === from));
        continue;
      }
      // 3. Saved here with the raid and nothing in it: it stays empty.
      if (savedHere.has(raidId)) {
        keep.add(raidId);
        continue;
      }
    }
    // 4. Copy from the latest earlier night it ran on: published if it has any.
    const ran = theirs.filter((x) => x.night.startsAt <= now && x.night.startsAt < night.startsAt);
    const latest = ran.reduce<Date | null>((d, x) => (!d || x.night.startsAt > d ? x.night.startsAt : d), null);
    if (!latest) {
      keep.add(raidId);
      continue;
    }
    const fromNight = ran.filter((x) => x.night.startsAt.getTime() === latest.getTime());
    copy(fromNight.some((x) => x.published) ? fromNight.filter((x) => x.published) : fromNight.filter((x) => !x.published));
  }
  return { stored: stored.filter((x) => keep.has(x.raidId)), carried };
}

/** A night's wants for some raids, draft or published, read defensively. */
export async function wantsOf(db: Tx | typeof prisma, raidNightId: string, raidIds: readonly string[], published: boolean): Promise<SheetWant[]> {
  if (!raidIds.length) return [];
  const rows = await db.lineupWant.findMany({ where: { raidNightId, raidId: { in: [...raidIds] }, published }, orderBy: [{ raidId: "asc" }, { group: "asc" }, { slot: "asc" }] });
  return rows.flatMap((w) => {
    const specs = storedWant(w.specs);
    return specs ? [{ raidId: w.raidId, group: w.group, slot: w.slot, specs }] : [];
  });
}

export interface SaveResult {
  version: number;
  state: LineupState;
  savedAt: Date;
  publishedAt: Date | null;
}

interface SpotInput {
  raidId: string;
  group: number;
  slot: number;
  key: string;
  spec: SpotSpec;
}

function readSpots(raw: unknown): SpotInput[] {
  if (!Array.isArray(raw)) throw new LineupRefused("bad_request");
  if (raw.length > SPOTS_MAX) throw new LineupRefused("too_many");
  return raw.map((s: unknown) => {
    if (!s || typeof s !== "object") throw new LineupRefused("bad_request");
    const o = s as Record<string, unknown>;
    const spec = o.spec === "OFF" ? "OFF" : o.spec === "MAIN" || o.spec === undefined ? "MAIN" : null;
    if (typeof o.raidId !== "string" || typeof o.key !== "string" || !Number.isInteger(o.group) || !Number.isInteger(o.slot) || !spec) throw new LineupRefused("bad_request");
    if (!UUID.test(o.raidId) || !UUID.test(o.key)) throw new LineupRefused("bad_spot");
    return { raidId: o.raidId.toLowerCase(), group: o.group as number, slot: o.slot as number, key: o.key.toLowerCase(), spec };
  });
}

function readWants(raw: unknown): SheetWant[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new LineupRefused("bad_request");
  if (raw.length > SPOTS_MAX) throw new LineupRefused("too_many");
  return raw.flatMap((w: unknown) => {
    if (!w || typeof w !== "object") throw new LineupRefused("bad_request");
    const o = w as Record<string, unknown>;
    if (typeof o.raidId !== "string" || !Number.isInteger(o.group) || !Number.isInteger(o.slot)) throw new LineupRefused("bad_request");
    if (!UUID.test(o.raidId)) throw new LineupRefused("bad_spot");
    const specs = cleanWant(o.specs);
    if (specs === "bad") throw new LineupRefused("bad_want");
    return specs ? [{ raidId: o.raidId.toLowerCase(), group: o.group as number, slot: o.slot as number, specs }] : [];
  });
}

/**
 * Saves a night's draft (lineup.manage on its team), and with `publish`,
 * publishes it too: raiders then see exactly this. `version` is the one the
 * sheet was opened at (0 for none saved yet): a save in between is refused as
 * stale, naming who saved and when, so the officer's sheet stays on screen.
 */
export async function saveLineup(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidNightId: unknown; version: unknown; order: unknown; spots: unknown; wants?: unknown; publish?: unknown },
  now = new Date(),
): Promise<SaveResult> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new LineupRefused("not_found");
  await authorize(directory, actor, "lineup.manage", { teamId: found.teamId });
  if (!Number.isInteger(input.version) || (input.version as number) < 0) throw new LineupRefused("bad_request");
  if (!Array.isArray(input.order) || input.order.length > 24 || input.order.some((x) => typeof x !== "string")) throw new LineupRefused("bad_request");
  const version = input.version as number;
  const order = (input.order as string[]).map((x) => x.toLowerCase());
  const spots = readSpots(input.spots);
  const wants = readWants(input.wants);
  const publish = input.publish === true;
  const person = actingPerson(actor);
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, found.teamId);
    await tx.$executeRaw`INSERT INTO "NightLineup" ("id", "guildId", "teamId", "raidNightId", "raidOrder", "publishedOrder", "version") VALUES (gen_random_uuid(), ${team.guildId}::uuid, ${team.id}::uuid, ${id}::uuid, '{}', '{}', 0) ON CONFLICT ("raidNightId") DO NOTHING`;
    await tx.$queryRaw`SELECT "id" FROM "NightLineup" WHERE "raidNightId" = ${id}::uuid FOR UPDATE`;
    const night = await loadNight(tx, id);
    if (!night || night.removedAt) throw new LineupRefused("not_found");
    const lineup = night.lineup!;
    if (lineup.version !== version) {
      throw new LineupRefused("stale", { savedBy: await nameOf(team.guildId, lineup.savedById, tx), savedAt: lineup.savedAt, version: lineup.version });
    }
    if (night.cancelledAt) throw new LineupRefused("cancelled");
    const raids = sheetRaids(night);
    const raidById = new Map(raids.map((r) => [r.id, r]));
    // The order lists the raids the sheet knew: saving over a raid it never
    // saw would wipe that raid's lineup, so the raids must be tonight's.
    const knew = new Set(order);
    if (knew.size !== raids.length || raids.some((r) => !knew.has(r.id))) throw new LineupRefused("raids_changed");
    // Keys are memberships in this guild.
    const members = await tx.guildMember.findMany({ where: { guildId: team.guildId, id: { in: [...new Set(spots.map((s) => s.key))] } }, select: { id: true, personId: true } });
    const personOf = new Map(members.map((m) => [m.id, m.personId]));
    const seen = new Set<string>();
    for (const s of spots) {
      const raid = raidById.get(s.raidId);
      if (!raid || s.group < 1 || s.group > raid.groups || s.slot < 1 || s.slot > 5 || !personOf.has(s.key)) throw new LineupRefused("bad_spot");
      const at = `${s.raidId}:${s.group}:${s.slot}`;
      if (seen.has(at)) throw new LineupRefused("slot_taken");
      seen.add(at);
    }
    const wanted = new Set<string>();
    for (const w of wants) {
      const raid = raidById.get(w.raidId);
      if (!raid || w.group < 1 || w.group > raid.groups || w.slot < 1 || w.slot > 5) throw new LineupRefused("bad_spot");
      const at = `${w.raidId}:${w.group}:${w.slot}`;
      if (wanted.has(at)) throw new LineupRefused("bad_request");
      wanted.add(at);
    }
    // What the sheet opened with, copied spots included, so saving it as it opened always works.
    const opened = await sheetSpots(tx, night, raids.map((r) => r.id), now);
    const before = [...opened.stored, ...opened.carried];
    const had = new Set(before.map((b) => `${b.raidId}:${b.personId}`));
    const hadSpec = new Map(before.map((b) => [`${b.raidId}:${b.personId}`, b.spec]));
    const { byPerson, forgotten } = await nightPeople(night, [...new Set(spots.map((s) => personOf.get(s.key)!))], now, tx);
    // A forgotten person is never named, even to an officer.
    const nameFor = (personId: string) => (forgotten.has(personId) ? null : byPerson.get(personId)?.person.name) ?? "Someone";
    // Someone placed who isn't in: only if they already held that raid's spot (it stays marked).
    const notIn = spots.filter((s) => {
      const personId = personOf.get(s.key)!;
      return byPerson.get(personId)?.state !== "IN" && !had.has(`${s.raidId}:${personId}`);
    });
    if (notIn.length) throw new LineupRefused("not_in", { names: [...new Set(notIn.map((s) => nameFor(personOf.get(s.key)!)))] });
    const noOs = spots.filter((s) => {
      const personId = personOf.get(s.key)!;
      const p = byPerson.get(personId);
      return s.spec === "OFF" && !p?.person.offSpec && hadSpec.get(`${s.raidId}:${personId}`) !== "OFF";
    });
    if (noOs.length) throw new LineupRefused("no_os", { names: [...new Set(noOs.map((s) => nameFor(personOf.get(s.key)!)))] });
    // Once per card: a clash the stored draft already had is kept (and marked); a new one is refused.
    const cards = lineupCards(raids, order);
    const card = cardOf(cards);
    const clashes = (list: readonly { raidId: string; personId: string }[]) => {
      const count = new Map<string, number>();
      for (const s of list) {
        const k = `${card.get(s.raidId)}:${s.personId}`;
        count.set(k, (count.get(k) ?? 0) + 1);
      }
      return new Set([...count].filter(([, n]) => n > 1).map(([k]) => k));
    };
    // Twice in one raid is never allowed, whatever an old save held.
    const inRaid = new Set<string>();
    const sameRaid = spots.map((s) => `${s.raidId}:${personOf.get(s.key)!}`).filter((k) => (inRaid.has(k) ? true : (inRaid.add(k), false)));
    if (sameRaid.length) throw new LineupRefused("twice", { names: [...new Set(sameRaid.map((k) => nameFor(k.split(":")[1]!)))] });
    const oldClashes = clashes(before);
    const newClashes = [...clashes(spots.map((s) => ({ raidId: s.raidId, personId: personOf.get(s.key)! })))].filter((k) => !oldClashes.has(k));
    if (newClashes.length) throw new LineupRefused("twice", { names: [...new Set(newClashes.map((k) => nameFor(k.split(":")[1]!)))] });

    const raidIds = raids.map((r) => r.id);
    const known = new Set(raidIds);
    const cleanOrder = [...new Set(order.filter((x) => known.has(x)))];
    const finalOrder = [...cleanOrder, ...cards.flatMap((c) => c.raidIds).filter((x) => !cleanOrder.includes(x))];
    await tx.lineupSpot.deleteMany({ where: { raidNightId: id, raidId: { in: raidIds }, published: false } });
    const rows = spots.map((s) => ({ guildId: team.guildId, teamId: team.id, raidNightId: id, raidId: s.raidId, personId: personOf.get(s.key)!, group: s.group, slot: s.slot, spec: s.spec }));
    if (rows.length) await tx.lineupSpot.createMany({ data: rows.map((r) => ({ ...r, published: false })) });
    // A raid on this night that left another before it ran leaves nothing
    // behind there: this save is its lineup now, so an older draft elsewhere
    // can never come back over it.
    const onHere = night.raids.filter((r) => !raidOff(r, night)).map((r) => r.id);
    if (onHere.length) await tx.lineupSpot.deleteMany({ where: { raidId: { in: onHere }, raidNightId: { not: id }, published: false, night: { startsAt: { gt: now } } } });
    await tx.lineupWant.deleteMany({ where: { raidNightId: id, raidId: { in: raidIds }, published: false } });
    const wantRows = wants.map((w) => ({ guildId: team.guildId, teamId: team.id, raidNightId: id, raidId: w.raidId, group: w.group, slot: w.slot, specs: w.specs }));
    if (wantRows.length) await tx.lineupWant.createMany({ data: wantRows.map((r) => ({ ...r, published: false })) });
    if (publish) {
      await tx.lineupSpot.deleteMany({ where: { raidNightId: id, raidId: { in: raidIds }, published: true } });
      if (rows.length) await tx.lineupSpot.createMany({ data: rows.map((r) => ({ ...r, published: true })) });
      await tx.lineupWant.deleteMany({ where: { raidNightId: id, raidId: { in: raidIds }, published: true } });
      if (wantRows.length) await tx.lineupWant.createMany({ data: wantRows.map((r) => ({ ...r, published: true })) });
    }
    const updated = await tx.nightLineup.update({
      where: { id: lineup.id },
      data: {
        raidOrder: finalOrder,
        savedAt: now,
        savedById: person?.id ?? null,
        version: lineup.version + 1,
        ...(publish ? { publishedOrder: finalOrder, publishedAt: now, publishedById: person?.id ?? null, publishedVersion: lineup.version + 1 } : {}),
      },
    });
    return {
      result: { version: updated.version, state: stateOf(updated), savedAt: now, publishedAt: updated.publishedAt },
      entry: {
        action: publish ? "lineup.publish" : "lineup.save",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [...new Set(rows.map((r) => r.personId))],
        targetIds: [id, lineup.id],
        change: { spots: rows.length, wants: wantRows.length, raids: raidIds.length, version: updated.version },
      },
    };
  });
}

// ---------------------------------------------------------------------------
// What raiders see: the published lineup, never the draft.

export interface PublishedSpot {
  group: number;
  slot: number;
  /** Null when the spot reads "Open": its person isn't in tonight any more (or was forgotten). */
  person: { name: string | null; wowClass: WowClass | null; type: LineupPerson["type"]; lead: LineupPerson["lead"]; role: SpecRole; spec: string | null; offRole: SpecRole | null; offSpec: string | null; spec_: SpotSpec; me: boolean } | null;
}

export interface PublishedRaid {
  night: { id: string; startsAt: Date; lengthMinutes: number; kind: NightKind; cancelled: boolean };
  timezone: string;
  teamName: string;
  teamId: string;
  guildId: string;
  raid: LineupRaid;
  card: { name: string; raids: number };
  /** The card's people in tonight on MS, and who can tank or heal (MS or OS): the supply line. */
  supply: { tanks: number; healers: number; damage: number; canTank: number; canHeal: number };
  spots: PublishedSpot[];
  /** What the published open spots want; shown only where a spot reads Open. */
  wants: SheetWant[];
  publishedAt: Date;
  publishedBy: string | null;
}

/** One raid's published lineup on a night (night.view on its team). Refused as not_found when it isn't published. */
export async function publishedRaid(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; raidId: unknown }, now = new Date()): Promise<PublishedRaid> {
  const id = asUuid(input.raidNightId);
  const raidId = asUuid(input.raidId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new LineupRefused("not_found");
  await authorize(directory, actor, "night.view", { teamId: found.teamId });
  const night = await loadNight(prisma, id);
  // A cancelled night gives out no lineup; restored, it's back as it was.
  if (!night || night.removedAt || night.cancelledAt || night.team.removedAt || !night.lineup?.publishedAt) throw new LineupRefused("not_found");
  const raids = sheetRaids(night);
  const raid = raids.find((r) => r.id === raidId);
  if (!raid || !night.lineup.publishedOrder.includes(raidId)) throw new LineupRefused("not_found");
  const stored = await prisma.lineupSpot.findMany({ where: { raidNightId: id, raidId, published: true }, orderBy: [{ group: "asc" }, { slot: "asc" }] });
  const { byPerson, forgotten } = await nightPeople(night, stored.map((s) => s.personId), now);
  const levels = await mappedLevels(directory, night.guildId);
  const viewer = actingPerson(actor)?.id;
  const cards = lineupCards(raids.filter((r) => night.lineup!.publishedOrder.includes(r.id)), night.lineup.publishedOrder);
  const card = cards.find((c) => c.raidIds.includes(raidId))!;
  const inTonight = [...byPerson.values()].filter((p) => p.state === "IN").map((p) => p.person);
  const main = (r: SpecRole) => inTonight.filter((p) => p.role === r).length;
  const can = (r: SpecRole) => inTonight.filter((p) => p.role === r || p.offRole === r).length;
  return {
    night: { id, startsAt: night.startsAt, lengthMinutes: night.lengthMinutes, kind: night.kind, cancelled: night.cancelledAt !== null },
    timezone: night.team.guild.timezone,
    teamName: night.team.name,
    teamId: night.teamId,
    guildId: night.guildId,
    raid,
    card: { name: card.name, raids: card.raidIds.length },
    supply: { tanks: main("TANK"), healers: main("HEALER"), damage: main("DAMAGE"), canTank: can("TANK"), canHeal: can("HEALER") },
    spots: stored.map((s) => {
      const p = byPerson.get(s.personId);
      if (!p || p.state !== "IN" || forgotten.has(s.personId)) return { group: s.group, slot: s.slot, person: null };
      const q = p.person;
      const off = s.spec === "OFF" && !!q.offSpec;
      return {
        group: s.group,
        slot: s.slot,
        person: { name: q.name, wowClass: q.wowClass, type: q.type, lead: levels(q.discordId), role: q.role, spec: q.spec, offRole: q.offRole, offSpec: q.offSpec, spec_: off ? "OFF" : "MAIN", me: s.personId === viewer },
      };
    }),
    wants: await wantsOf(prisma, id, [raidId], true),
    publishedAt: night.lineup.publishedAt,
    publishedBy: await nameOf(night.guildId, night.lineup.publishedById),
  };
}

export interface NightLineupSummary {
  /** Raids raiders can open a lineup for: published on this night. */
  publishedRaidIds: string[];
  /** The draft's state, officers only. */
  state: LineupState | null;
  /** Officers only: published spots whose person isn't in any more ("1 spot to fill"). */
  toFill: number | null;
  /**
   * Officers only: raids on this night that raiders can't see a lineup for,
   * though the night was published or the raid was published on another night
   * before it moved here ("Not published here yet: Hyjal Summit 1").
   */
  unpublished: string[] | null;
  /** The viewer's own lines, one per card, once the night is published and they're in. */
  mine: { card: string; raidId: string | null; raid: string | null; group: number | null; os: string | null; state: "placed" | "not_placed" | "no_lineup" }[] | null;
}

/** What the Night page shows of a night's lineup. Callers have checked night.view; `officer` is lineup.manage. */
export async function nightLineupSummary(raidNightId: string, viewerPersonId: string | undefined, officer: boolean, now = new Date()): Promise<NightLineupSummary> {
  const night = await loadNight(prisma, raidNightId);
  const unpublishedHere = async (shown: string[]) => {
    if (!officer || !night || night.cancelledAt || night.startsAt <= now) return officer ? [] : null;
    const on = sheetRaids(night).filter((r) => night.raids.some((x) => x.id === r.id && !raidOff(x, night)) && !shown.includes(r.id));
    if (!on.length) return [];
    // Published with a raid left empty is a choice; a raid that came since isn't.
    const lineup = night.lineup;
    if (lineup?.publishedAt) return on.filter((r) => !lineup.publishedOrder.includes(r.id)).map((r) => r.name);
    const elsewhere = await prisma.lineupSpot.findMany({ where: { raidId: { in: on.map((r) => r.id) }, raidNightId: { not: night.id }, published: true }, select: { raidId: true }, distinct: ["raidId"] });
    return on.filter((r) => elsewhere.some((e) => e.raidId === r.id)).map((r) => r.name);
  };
  if (!night?.lineup) return { publishedRaidIds: [], state: officer ? "NEW" : null, toFill: officer ? 0 : null, unpublished: await unpublishedHere([]), mine: null };
  const raids = sheetRaids(night);
  let publishedIds = night.lineup.publishedAt && !night.cancelledAt ? raids.filter((r) => night.lineup!.publishedOrder.includes(r.id)).map((r) => r.id) : [];
  const spots = publishedIds.length ? await prisma.lineupSpot.findMany({ where: { raidNightId, raidId: { in: publishedIds }, published: true } }) : [];
  // A raid published with nobody on it has no lineup to view.
  publishedIds = publishedIds.filter((id) => spots.some((s) => s.raidId === id));
  const viewerIn = viewerPersonId ? [viewerPersonId] : [];
  const { byPerson } = await nightPeople(night, [...new Set([...spots.map((s) => s.personId), ...viewerIn])], now);
  const toFill = officer ? spots.filter((s) => byPerson.get(s.personId)?.state !== "IN").length : null;
  let mine: NightLineupSummary["mine"] = null;
  if (viewerPersonId && publishedIds.length && byPerson.get(viewerPersonId)?.state === "IN") {
    const cards = lineupCards(raids.filter((r) => publishedIds.includes(r.id)), night.lineup.publishedOrder);
    const me = byPerson.get(viewerPersonId)!.person;
    mine = cards.map((c) => {
      const cardSpots = spots.filter((s) => c.raidIds.includes(s.raidId));
      const spot = cardSpots.find((s) => s.personId === viewerPersonId);
      const raid = spot ? raids.find((r) => r.id === spot.raidId)! : null;
      const os = spot?.spec === "OFF" && me.offSpec ? me.offSpec : null;
      return {
        card: c.name,
        raidId: raid?.id ?? null,
        raid: raid?.name ?? null,
        group: spot?.group ?? null,
        os,
        state: spot ? "placed" : cardSpots.length ? "not_placed" : "no_lineup",
      };
    });
  }
  return { publishedRaidIds: publishedIds, state: officer ? stateOf(night.lineup) : null, toFill, unpublished: await unpublishedHere(publishedIds), mine };
}

export { checkAccess };
