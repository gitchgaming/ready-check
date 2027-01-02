import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { actingPerson, authorize, checkAccess, mappedLevels, raidersOnSiteIn, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited } from "./teams.js";
import { lockTeamForRaids, weekStartOf } from "./raidNights.js";
import { bossTotal, FULL_RAID, instanceName, instanceShort, RAID_ORDER, raidNames } from "./raidInstances.js";
import { raidOff } from "./raidState.js";
import { blockedBy, lockoutSaves, savedByPerson, type SavedTo } from "./raidSaves.js";
import { countedSignUpNoShows } from "./countedNoShows.js";
import { countedAt, countedPlaces, freelancerCheck, freelancerPeople, whosIn, type RosterPerson } from "./nightRoster.js";
import type { NightKind, SpecRole, SpecSlot, WowClass } from "./generated/prisma/client.js";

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
// count. Nobody is moved by itself.
//
// Subs (owner, 2027-01-01): a raid's mini bench, people left over who may
// swap in on bosses. A sub is a spot in group SUB_GROUP (0), slot 1 to
// SUBS_MAX, so it saves, carries, publishes and locks like any spot, and
// takes the person's one place on the card. Subs never count: not the fill,
// roles, tokens or buffs. Raids with one boss take none. The sheet stays editable after the night,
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
  bad_request: "That lineup couldn't be read.",
  final: "That raid is final, so its spots can't change. Allow changes first.",
  none_final: "No raid is final yet, so Publish night has nothing to publish. Mark a raid as final, or publish it by itself.",
  published_clash: "Someone would be in two raids of one card for raiders.",
  undo_clash: "Undoing it would put someone in two raids of one card for raiders.",
  saved_elsewhere: "Someone is saved to another copy of that raid this lockout, so the game won't let them in. Take them out first.",
  no_subs: "A raid with one boss doesn't take subs.",
  undo_gone: "That lock can't be undone any more: it's been too long, or the raid changed since. Unlock it to edit.",
} as const;
export type LineupRefusalCode = keyof typeof LINEUP_REFUSALS;

export class LineupRefused extends Error {
  constructor(
    readonly code: LineupRefusalCode,
    /**
     * For not_in, twice, no_os and published_clash: who is in the way (their names, as the sheet shows them). For stale: who saved, and when.
     * For final: the final raids the save would change. For published_clash: the raids that would have to be published too.
     */
    readonly detail: { names?: string[]; savedBy?: string | null; savedAt?: Date | null; version?: number; raidIds?: string[]; savedTo?: SavedTo[] } = {},
  ) {
    super(LINEUP_REFUSALS[code]);
    this.name = "LineupRefused";
  }
}

/** A Discord lineup post would go up this long before the night starts (the spec's 24 hours). */
export const POST_BEFORE_MS = 24 * 60 * 60 * 1000;
/** How long a lock's Undo puts back what raiders saw before (UX: a slip on one small icon must be reversible). */
export const LOCK_UNDO_MS = 10 * 60 * 1000;
/** How long a raid just locked in waits before it goes up in Discord by itself, so an Undo inside the 24 hours never posts (UX). */
export const LOCK_HOLD_MS = 60 * 1000;
/** The selection box's attendance window, in lockout weeks (the attendance card's). */
export const SIT_WEEKS = 4;
/** The most raids a night holds is 12; twelve 40s. */
export const SPOTS_MAX = 480;
/** A sub's group: subs are spots with no group of five. */
export const SUB_GROUP = 0;
/** The most subs one raid holds. */
export const SUBS_MAX = 10;
/** Whether a raid of this instance takes subs: only raids with more than one boss (owner: nobody swaps mid-fight on a one-boss raid). */
export const takesSubs = (instance: string): boolean => (bossTotal(instance) ?? 0) > 1;
/** Whether a stored spot is a sub. */
export const isSub = (s: { group: number }): boolean => s.group === SUB_GROUP;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL = "00000000-0000-0000-0000-000000000000";
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id.toLowerCase() : NIL);

export type SpotSpec = SpecSlot;

export interface LineupRaid {
  id: string;
  instance: string;
  size: number;
  /** Whether it takes subs (more than one boss). */
  subs: boolean;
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
  /** The raids they're saved to this lockout, by the character they play here: they can't go in another copy of one (raidSaves.ts). */
  saved: SavedTo[];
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
  /** SUB_GROUP (0) for a sub, whose slot is their place in the raid's Subs list. */
  group: number;
  slot: number;
  key: string;
  spec: SpotSpec;
}

export type LineupState = "NEW" | "DRAFT" | "PUBLISHED" | "PUBLISHED_DRAFT";
/** One raid's publish: never published, published as the draft stands, or changed since. */
export type RaidPublishState = "NONE" | "PUBLISHED" | "CHANGED";
/** Who did something to a raid, and when (a publish, or marking it final). */
export interface RaidStamp {
  at: Date;
  by: string | null;
}

export interface LineupSheet {
  night: { id: string; startsAt: Date; lengthMinutes: number; kind: NightKind; cancelled: boolean; started: boolean };
  /** Each raid with saves this lockout: how many characters are saved to it, and how many of those aren't in tonight. */
  raidSaved: Record<string, { saved: number; out: number }>;
  guildId: string;
  teamId: string;
  teamName: string;
  timezone: string;
  raids: LineupRaid[];
  /** In the night's order (the draft's). */
  cards: LineupCard[];
  people: LineupPerson[];
  spots: SheetSpot[];
  /** Raids whose spots were copied from the night they ran on before: not saved here yet. */
  carried: string[];
  version: number;
  state: LineupState;
  savedAt: Date | null;
  savedBy: string | null;
  publishedAt: Date | null;
  publishedBy: string | null;
  /** Each raid's publish state (every raid on the sheet). */
  raidStatus: Record<string, RaidPublishState>;
  /** Each published raid's last publish. */
  raidPublished: Record<string, RaidStamp>;
  /** The raids marked final, in the night's order, and who marked each. */
  final: string[];
  finalBy: Record<string, RaidStamp>;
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
  return raidNames(all).map(({ raid, name, label }) => ({ id: raid.id, instance: raid.instance, size: raid.size, subs: takesSubs(raid.instance), name, label, groups: Math.max(1, Math.floor(raid.size / 5)) }));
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

/**
 * Each person's attendance over the last SIT_WEEKS lockout weeks: call-outs,
 * no-shows and, from published lineups, sits. No-shows are those marked on a
 * Raider's or Trial's place, and those on a sign-up that count (countedNoShows.ts:
 * in the lineup, on an Optional night or brought in on a Mandatory one).
 */
async function attendanceOf(night: StoredNight, personIds: readonly string[], now: Date): Promise<Map<string, LineupPerson["attendance"]>> {
  const from = DateTime.fromJSDate(weekStartOf(night.team.guild, now)).minus({ weeks: SIT_WEEKS - 1 }).toJSDate();
  const nights = await prisma.raidNight.findMany({
    where: { teamId: night.teamId, kind: "MANDATORY", removedAt: null, cancelledAt: null, weekStart: { gte: from }, startsAt: { lte: now } },
    select: {
      id: true,
      startsAt: true,
      lineup: { select: { publishedAt: true, publishedOrder: true } },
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
    prisma.nightMark.findMany({ where: { raidNightId: { in: ids }, personId: { in: [...personIds] } }, select: { raidNightId: true, personId: true, teamMemberId: true, mark: true } }),
    prisma.lineupSpot.findMany({ where: { raidNightId: { in: ids }, published: true }, select: { raidNightId: true, raidId: true, personId: true, group: true } }),
    prisma.raid.findMany({ where: { teamId: night.teamId, weekStart: { gte: from } }, select: { id: true, instance: true } }),
  ]);
  const instanceOf = new Map(raids.map((r) => [r.id, r.instance]));
  const startOf = new Map(nights.map((n) => [n.id, n.startsAt]));
  const counted = await countedAt(night.teamId);
  const result = new Map<string, LineupPerson["attendance"]>(personIds.map((id) => [id, { satOut: null, satOutLast: null, noShows: 0, noShowLast: null, calledOut: 0, held: nights.length }]));
  for (const o of outs) result.get(o.personId)!.calledOut++;
  const missed = [
    ...marks.filter((m) => m.mark === "NO_SHOW" && m.teamMemberId !== null).map((m) => ({ personId: m.personId, at: startOf.get(m.raidNightId)! })),
    ...(await countedSignUpNoShows({ teamId: night.teamId, personIds, from, now })).map((n) => ({ personId: n.personId, at: n.startsAt })),
  ];
  for (const m of missed) {
    const r = result.get(m.personId)!;
    r.noShows++;
    if (!r.noShowLast || m.at > r.noShowLast) r.noShowLast = m.at;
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
    // A sub who never swapped in sat out like anyone benched.
    const here = spots.filter((s) => s.raidNightId === n.id && ran.has(s.raidId) && !isSub(s));
    // Only an instance whose every raid that ran was published: a raid still a draft could have held them.
    const whole = (instance: string) => [...ran].filter((r) => instanceOf.get(r) === instance).every((r) => n.lineup!.publishedOrder.includes(r));
    const instances = new Set(here.map((s) => instanceOf.get(s.raidId)).filter((i): i is string => !!i && whole(i)));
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

interface SpotRow {
  raidId: string;
  personId: string;
  group: number;
  slot: number;
  spec: SpecSlot;
}
const spotKey = (r: SpotRow) => `${r.group}:${r.slot}:${r.personId}:${r.spec}`;
/** Whether two lists hold the same spots, in any order. */
function sameSpots(a: readonly SpotRow[], b: readonly SpotRow[]): boolean {
  if (a.length !== b.length) return false;
  const keys = new Set(a.map(spotKey));
  return b.every((x) => keys.has(spotKey(x)));
}

/** Each raid's publish state: its draft against its published spots. */
function raidStates(raidIds: readonly string[], publishedOrder: readonly string[], draft: readonly SpotRow[], published: readonly SpotRow[]): Record<string, RaidPublishState> {
  const out: Record<string, RaidPublishState> = {};
  for (const id of raidIds) {
    if (!publishedOrder.includes(id)) out[id] = "NONE";
    else out[id] = sameSpots(draft.filter((s) => s.raidId === id), published.filter((s) => s.raidId === id)) ? "PUBLISHED" : "CHANGED";
  }
  return out;
}

/** The night's state from its raids': published only when every raid is, and as it stands. */
function nightState(lineup: StoredNight["lineup"], states: Record<string, RaidPublishState>): LineupState {
  if (!lineup || (!lineup.savedAt && !lineup.publishedAt)) return "NEW";
  const all = Object.values(states);
  if (!lineup.publishedAt || all.every((x) => x === "NONE")) return all.length === 0 && lineup.publishedAt ? "PUBLISHED" : "DRAFT";
  return all.every((x) => x === "PUBLISHED") ? "PUBLISHED" : "PUBLISHED_DRAFT";
}

type StampJson = Record<string, { at: string; byId: string | null }>;
/** NightLineup.lockUndo: what each raid's latest lock-in replaced for raiders, while it can still be undone. */
type UndoSpot = { personId: string; group: number; slot: number; spec: SpotSpec };
/** `postNow`: an officer posted it now since, so Discord doesn't hold it (Security review 7). */
export type LockUndoJson = Record<string, { at: string; byId: string | null; postNow?: true; before: null | { spots: UndoSpot[]; stamp: { at: string; byId: string | null } | null } }>;
export const lockUndos = (raw: unknown): LockUndoJson => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as LockUndoJson) : {});
const stamps = (raw: unknown): StampJson => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as StampJson) : {});
/** A stamp map with names, for the raids given. */
async function namedStamps(guildId: string, raw: unknown, raidIds: readonly string[]): Promise<Record<string, RaidStamp>> {
  const map = stamps(raw);
  const ids = raidIds.filter((id) => map[id]);
  const people = [...new Set(ids.map((id) => map[id]!.byId).filter((x): x is string => !!x))];
  const names = new Map(await Promise.all(people.map(async (p) => [p, await nameOf(guildId, p)] as const)));
  return Object.fromEntries(ids.map((id) => [id, { at: new Date(map[id]!.at), by: map[id]!.byId ? (names.get(map[id]!.byId!) ?? null) : null }]));
}

/** Every raid of a card that's on the night is published: only then does the card say who's benched or not placed. */
function wholeCards(raids: readonly LineupRaid[], order: readonly string[], published: readonly string[]): Set<string> {
  return new Set(lineupCards(raids, order).filter((c) => c.raidIds.every((id) => published.includes(id))).flatMap((c) => c.raidIds));
}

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
  const [levels, attendance, marks, raidersSee, savedBy, publishedBy] = await Promise.all([
    mappedLevels(directory, night.guildId),
    attendanceOf(night, [...byPerson.keys()], now),
    started ? prisma.nightMark.findMany({ where: { raidNightId: id }, select: { personId: true, mark: true } }) : Promise.resolve([]),
    raidersOnSiteIn(night.guildId),
    nameOf(night.guildId, night.lineup?.savedById ?? null),
    nameOf(night.guildId, night.lineup?.publishedById ?? null),
  ]);
  const markOf = new Map(marks.map((m) => [m.personId, m.mark]));
  const saved = await savedByPerson(prisma, night, [...byPerson.keys()]);
  const raidSaved: LineupSheet["raidSaved"] = {};
  for (const x of await lockoutSaves(prisma, night.guildId, night.weekStart, { forTeamId: night.teamId })) {
    if (!raidIds.includes(x.raidId)) continue;
    const r = (raidSaved[x.raidId] ??= { saved: 0, out: 0 });
    r.saved++;
    if (byPerson.get(x.personId)?.state !== "IN") r.out++;
  }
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
        saved: saved.get(personId) ?? [],
      },
    ];
  });
  const cards = lineupCards(raids, night.lineup?.raidOrder ?? []);
  const publishedRows = night.lineup?.publishedAt ? await prisma.lineupSpot.findMany({ where: { raidNightId: id, raidId: { in: raidIds }, published: true } }) : [];
  const raidStatus = raidStates(raidIds, night.lineup?.publishedOrder ?? [], all, publishedRows);
  const order = cards.flatMap((c) => c.raidIds);
  const final = order.filter((r) => night.lineup?.finalRaidIds.includes(r));
  const [raidPublished, finalBy] = await Promise.all([
    namedStamps(night.guildId, night.lineup?.raidPublished, raidIds.filter((r) => raidStatus[r] !== "NONE")),
    namedStamps(night.guildId, night.lineup?.raidFinal, final),
  ]);
  return {
    night: { id, startsAt: night.startsAt, lengthMinutes: night.lengthMinutes, kind: night.kind, cancelled: night.cancelledAt !== null, started },
    raidSaved,
    guildId: night.guildId,
    teamId: night.teamId,
    teamName: night.team.name,
    timezone: night.team.guild.timezone,
    raids,
    cards,
    people,
    spots: all.flatMap((s) => (keyOf.has(s.personId) ? [{ raidId: s.raidId, group: s.group, slot: s.slot, key: keyOf.get(s.personId)!, spec: s.spec }] : [])),
    carried,
    version: night.lineup?.version ?? 0,
    state: nightState(night.lineup, raidStatus),
    savedAt: night.lineup?.savedAt ?? null,
    savedBy,
    publishedAt: night.lineup?.publishedAt ?? null,
    publishedBy,
    raidStatus,
    raidPublished,
    final,
    finalBy,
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

export interface SaveResult {
  version: number;
  state: LineupState;
  savedAt: Date;
  publishedAt: Date | null;
  /** The raids this save published (none for a plain save). */
  published: string[];
  raidStatus: Record<string, RaidPublishState>;
  final: string[];
}

/** A list of raid ids in a save (raids to publish, to mark final, to allow changes to). */
function readIds(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 24 || raw.some((x) => typeof x !== "string" || !UUID.test(x))) throw new LineupRefused("bad_request");
  return [...new Set((raw as string[]).map((x) => x.toLowerCase()))];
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

/**
 * Saves a night's draft (lineup.manage on its team). `version` is the one the
 * sheet was opened at (0 for none saved yet): a save in between is refused as
 * stale, naming who saved and when, so the officer's sheet stays on screen.
 *
 * In the same save: `finalOn` locks raids in and publishes them (the owner:
 * the lock does what Publish did), and `finalOff` allows changes to them again
 * while raiders keep what was published (a final raid's spots must come back
 * exactly as stored, or the save is refused as `final`); `publish` (the old
 * Publish night, no longer offered) publishes the final
 * raids whose draft differs from what raiders see, and `publishRaids`
 * publishes those raids whether final or not (the owner's "forced
 * individually"). Publishing copies a raid's draft to what raiders see and
 * touches no other raid's published spots; it's refused as published_clash
 * where raiders would then see someone twice on one card.
 */
export async function saveLineup(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidNightId: unknown; version: unknown; order: unknown; spots: unknown; publish?: unknown; publishRaids?: unknown; finalOn?: unknown; finalOff?: unknown },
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
  const publish = input.publish === true;
  const publishRaids = readIds(input.publishRaids);
  const finalOn = readIds(input.finalOn);
  const finalOff = readIds(input.finalOff);
  if (finalOn.some((x) => finalOff.includes(x))) throw new LineupRefused("bad_request");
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
    if ([...publishRaids, ...finalOn, ...finalOff].some((x) => !raidById.has(x))) throw new LineupRefused("bad_request");
    // Keys are memberships in this guild.
    const members = await tx.guildMember.findMany({ where: { guildId: team.guildId, id: { in: [...new Set(spots.map((s) => s.key))] } }, select: { id: true, personId: true } });
    const personOf = new Map(members.map((m) => [m.id, m.personId]));
    const seen = new Set<string>();
    for (const s of spots) {
      const raid = raidById.get(s.raidId);
      if (raid && isSub(s) && !raid.subs) throw new LineupRefused("no_subs");
      const fits = !!raid && (isSub(s) ? s.slot >= 1 && s.slot <= SUBS_MAX : s.group >= 1 && s.group <= raid.groups && s.slot >= 1 && s.slot <= 5);
      if (!raid || !fits || !personOf.has(s.key)) throw new LineupRefused("bad_spot");
      const at = `${s.raidId}:${s.group}:${s.slot}`;
      if (seen.has(at)) throw new LineupRefused("slot_taken");
      seen.add(at);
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
    // Who's already saved: a character saved to another copy of a raid this lockout can't be put in
    // it. One already there when the save was recorded stays, marked, until an officer takes them out.
    const saved = await savedByPerson(tx, night, [...new Set(spots.map((s) => personOf.get(s.key)!))]);
    const blocked = (s: { raidId: string; key: string }) => blockedBy(saved.get(personOf.get(s.key)!), raidById.get(s.raidId)!);
    const newlySaved = spots.filter((s) => blocked(s) && !had.has(`${s.raidId}:${personOf.get(s.key)!}`));
    // Where they're saved, once each, so the refusal can name it and link to its Who was in.
    const whereSaved = (list: typeof spots) => [...new Map(list.map((s) => blocked(s)!).map((w) => [w.raidId, w])).values()];
    if (newlySaved.length) throw new LineupRefused("saved_elsewhere", { names: [...new Set(newlySaved.map((s) => nameFor(personOf.get(s.key)!)))], raidIds: [...new Set(newlySaved.map((s) => s.raidId))], savedTo: whereSaved(newlySaved) });

    const raidIds = raids.map((r) => r.id);
    const known = new Set(raidIds);
    const asRows = spots.map((s) => ({ raidId: s.raidId, personId: personOf.get(s.key)!, group: s.group, slot: s.slot, spec: s.spec }));
    // Final: a raid that was final and stays so must come back exactly as stored.
    const wasFinal = lineup.finalRaidIds.filter((x) => known.has(x));
    const held = wasFinal.filter((x) => !finalOff.includes(x));
    const storedRows = await tx.lineupSpot.findMany({ where: { raidNightId: id, raidId: { in: raidIds } }, select: { raidId: true, personId: true, group: true, slot: true, spec: true, published: true } });
    const changedFinal = held.filter((r) => !sameSpots(asRows.filter((x) => x.raidId === r), storedRows.filter((x) => !x.published && x.raidId === r)));
    if (changedFinal.length) throw new LineupRefused("final", { raidIds: changedFinal, names: changedFinal.map((r) => raidById.get(r)!.name) });
    const nowFinal = new Set([...wasFinal.filter((x) => !finalOff.includes(x)), ...finalOn]);
    // What this save publishes: Publish night's final raids that differ from what raiders see, and any raid named.
    const oldPublished = storedRows.filter((x) => x.published);
    const upToDate = (r: string) => lineup.publishedOrder.includes(r) && sameSpots(asRows.filter((x) => x.raidId === r), oldPublished.filter((x) => x.raidId === r));
    // Locking a raid in publishes it (the owner, 2027-01-01: the lock does what Publish did).
    const toPublish = new Set([...publishRaids, ...finalOn.filter((r) => !upToDate(r)), ...(publish ? [...nowFinal].filter((r) => !upToDate(r)) : [])]);
    if (publish && nowFinal.size === 0 && publishRaids.length === 0) throw new LineupRefused("none_final");
    // Nor published or locked in with one of them still in it.
    const savedIn = spots.filter((s) => (toPublish.has(s.raidId) || finalOn.includes(s.raidId)) && blocked(s));
    if (savedIn.length) throw new LineupRefused("saved_elsewhere", { names: [...new Set(savedIn.map((s) => nameFor(personOf.get(s.key)!)))], raidIds: [...new Set(savedIn.map((s) => s.raidId))], savedTo: whereSaved(savedIn) });
    const cleanOrder = [...new Set(order.filter((x) => known.has(x)))];
    const finalOrder = [...cleanOrder, ...cards.flatMap((c) => c.raidIds).filter((x) => !cleanOrder.includes(x))];
    const publishedNow = new Set([...lineup.publishedOrder.filter((x) => known.has(x)), ...toPublish]);
    if (toPublish.size) {
      // What raiders would see: the raids published here, and the others' published spots as they are.
      const after = [...asRows.filter((x) => toPublish.has(x.raidId)), ...oldPublished.filter((x) => !toPublish.has(x.raidId) && publishedNow.has(x.raidId))];
      const seen = new Map<string, string[]>();
      for (const x of after) {
        const k = `${card.get(x.raidId)}:${x.personId}`;
        seen.set(k, [...(seen.get(k) ?? []), x.raidId]);
      }
      const oldClash = new Set(clashes(oldPublished.filter((x) => lineup.publishedOrder.includes(x.raidId))));
      const bad = [...seen].filter(([k, list]) => list.length > 1 && !oldClash.has(k));
      if (bad.length) {
        throw new LineupRefused("published_clash", {
          names: [...new Set(bad.map(([k]) => nameFor(k.split(":")[1]!)))],
          raidIds: [...new Set(bad.flatMap(([, list]) => list.filter((r) => !toPublish.has(r))))],
        });
      }
    }
    await tx.lineupSpot.deleteMany({ where: { raidNightId: id, raidId: { in: raidIds }, published: false } });
    const rows = spots.map((s) => ({ guildId: team.guildId, teamId: team.id, raidNightId: id, raidId: s.raidId, personId: personOf.get(s.key)!, group: s.group, slot: s.slot, spec: s.spec }));
    if (rows.length) await tx.lineupSpot.createMany({ data: rows.map((r) => ({ ...r, published: false })) });
    // A raid on this night that left another before it ran leaves nothing
    // behind there: this save is its lineup now, so an older draft elsewhere
    // can never come back over it.
    const onHere = night.raids.filter((r) => !raidOff(r, night)).map((r) => r.id);
    if (onHere.length) {
      await tx.lineupSpot.deleteMany({ where: { raidId: { in: onHere }, raidNightId: { not: id }, published: false, night: { startsAt: { gt: now } } } });
      // Its lock there goes too: a raid that moves is locked in again where it is now, and a lock
      // left over a deleted draft would refuse every save there if it came back (QA review 7, F2).
      const held = await tx.nightLineup.findMany({ where: { raidNightId: { not: id }, finalRaidIds: { hasSome: onHere }, night: { startsAt: { gt: now } } }, select: { id: true, finalRaidIds: true, raidFinal: true } });
      for (const other of held) {
        const keep = other.finalRaidIds.filter((r) => !onHere.includes(r));
        await tx.nightLineup.update({ where: { id: other.id }, data: { finalRaidIds: keep, raidFinal: Object.fromEntries(Object.entries(stamps(other.raidFinal)).filter(([r]) => keep.includes(r))) } });
      }
    }
    const published = finalOrder.filter((r) => toPublish.has(r));
    // The first publish after the start keeps the lineup as it stood then, so whose no-show counts never moves with it.
    const startSpots = published.length ? await startSpotsToSave(tx, night, lineup, now) : undefined;
    if (published.length) {
      await tx.lineupSpot.deleteMany({ where: { raidNightId: id, raidId: { in: published }, published: true } });
      const pub = rows.filter((r) => toPublish.has(r.raidId));
      if (pub.length) await tx.lineupSpot.createMany({ data: pub.map((r) => ({ ...r, published: true })) });
    }
    const stamp = { at: now.toISOString(), byId: person?.id ?? null };
    // What each raid locked in here replaced for raiders, for its Undo; older entries lapse.
    const oldStamps = stamps(lineup.raidPublished);
    const lockUndo = Object.fromEntries(
      Object.entries(lockUndos(lineup.lockUndo)).filter(([r, u]) => !toPublish.has(r) && !finalOff.includes(r) && now.getTime() - new Date(u.at).getTime() < LOCK_UNDO_MS),
    ) as LockUndoJson;
    for (const r of published.filter((x) => finalOn.includes(x) && !publishRaids.includes(x))) {
      const was = lineup.publishedOrder.includes(r);
      lockUndo[r] = { ...stamp, before: was ? { spots: oldPublished.filter((x) => x.raidId === r).map((x) => ({ personId: x.personId, group: x.group, slot: x.slot, spec: x.spec as SpotSpec })), stamp: oldStamps[r] ?? null } : null };
    }
    const raidPublished = { ...stamps(lineup.raidPublished), ...Object.fromEntries(published.map((r) => [r, stamp])) };
    const raidFinal = Object.fromEntries(Object.entries({ ...stamps(lineup.raidFinal), ...Object.fromEntries(finalOn.filter((r) => !wasFinal.includes(r)).map((r) => [r, stamp])) }).filter(([r]) => nowFinal.has(r) || (!known.has(r) && lineup.finalRaidIds.includes(r))));
    // A locked raid that's off the sheet now (closed, cancelled) keeps its lock for when it's back (QA review 7).
    const final = [...finalOrder.filter((r) => nowFinal.has(r)), ...lineup.finalRaidIds.filter((r) => !known.has(r))];
    const updated = await tx.nightLineup.update({
      where: { id: lineup.id },
      data: {
        raidOrder: finalOrder,
        savedAt: now,
        savedById: person?.id ?? null,
        version: lineup.version + 1,
        finalRaidIds: final,
        raidFinal,
        lockUndo,
        ...(startSpots ? { startSpots } : {}),
        ...(published.length
          ? { publishedOrder: finalOrder.filter((r) => publishedNow.has(r)), raidPublished, publishedAt: now, publishedById: person?.id ?? null, publishedVersion: lineup.version + 1 }
          : {}),
      },
    });
    const pubRows = [...rows.filter((r) => toPublish.has(r.raidId)), ...oldPublished.filter((x) => !toPublish.has(x.raidId))];
    const raidStatus = raidStates(raidIds, updated.publishedOrder, rows, pubRows);
    const markedOn = finalOn.filter((r) => !wasFinal.includes(r));
    const markedOff = finalOff.filter((r) => wasFinal.includes(r));
    return {
      result: { version: updated.version, state: nightState(updated, raidStatus), savedAt: now, publishedAt: updated.publishedAt, published, raidStatus, final: final.filter((r) => known.has(r)) },
      entry: {
        action: published.length ? "lineup.publish" : markedOn.length || markedOff.length ? "lineup.final" : "lineup.save",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [...new Set(rows.map((r) => r.personId))],
        targetIds: [id, lineup.id],
        change: {
          spots: rows.length,
          raids: raidIds.length,
          version: updated.version,
          ...(published.length ? { published } : {}),
          ...(markedOn.length ? { final: markedOn } : {}),
          ...(markedOff.length ? { allowChanges: markedOff } : {}),
        },
      },
    };
  });
}

/**
 * The published spots (subs left out) to keep as NightLineup.startSpots, read before a change to them
 * after the night began, when none are kept yet: so whose no-show counts never moves with a later
 * publish or Undo (countedNoShows.ts). Undefined when there's nothing to save.
 */
async function startSpotsToSave(tx: Tx, night: { id: string; startsAt: Date }, lineup: { startSpots: unknown }, now: Date) {
  if (night.startsAt > now || lineup.startSpots !== null) return undefined;
  return tx.lineupSpot.findMany({ where: { raidNightId: night.id, published: true, group: { not: SUB_GROUP } }, select: { raidId: true, personId: true }, orderBy: [{ raidId: "asc" }, { personId: "asc" }] });
}

/**
 * Undoes a lock-in (lineup.manage), for LOCK_UNDO_MS after it: raiders see
 * again what they saw before it, nothing if it had never been published, and
 * the raid is unlocked with its draft as it is (UX). Refused as `undo_gone`
 * once that time is up, or once the raid was unlocked or published again.
 */
export async function undoLock(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; raidId: unknown; version: unknown }, now = new Date()): Promise<SaveResult> {
  const id = asUuid(input.raidNightId);
  const raidId = asUuid(input.raidId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new LineupRefused("not_found");
  await authorize(directory, actor, "lineup.manage", { teamId: found.teamId });
  if (!Number.isInteger(input.version) || (input.version as number) < 0) throw new LineupRefused("bad_request");
  const person = actingPerson(actor);
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, found.teamId);
    await tx.$queryRaw`SELECT "id" FROM "NightLineup" WHERE "raidNightId" = ${id}::uuid FOR UPDATE`;
    const night = await loadNight(tx, id);
    if (!night || night.removedAt || !night.lineup) throw new LineupRefused("not_found");
    // A cancelled night's lineup can't change, as saveLineup says (engineering review).
    if (night.cancelledAt) throw new LineupRefused("cancelled");
    const lineup = night.lineup;
    if (lineup.version !== input.version) {
      throw new LineupRefused("stale", { savedBy: await nameOf(team.guildId, lineup.savedById, tx), savedAt: lineup.savedAt, version: lineup.version });
    }
    const undos = lockUndos(lineup.lockUndo);
    const entry = undos[raidId];
    const published = stamps(lineup.raidPublished)[raidId];
    const fresh = !!entry && now.getTime() - new Date(entry.at).getTime() < LOCK_UNDO_MS;
    if (!entry || !fresh || !lineup.finalRaidIds.includes(raidId) || published?.at !== entry.at) throw new LineupRefused("undo_gone");
    const before = entry.before;
    // Nobody may end up in two raids of one card for raiders (Security review 7): the raid's earlier
    // spots against what the card's other published raids show now. A clash raiders already see is kept.
    const sheetList = sheetRaids(night);
    const card = cardOf(lineupCards(sheetList, lineup.raidOrder));
    const mine = card.get(raidId);
    const others = await tx.lineupSpot.findMany({ where: { raidNightId: id, published: true, raidId: { in: lineup.publishedOrder.filter((r) => r !== raidId && card.get(r) === mine) } }, select: { raidId: true, personId: true } });
    const nowIn = await tx.lineupSpot.findMany({ where: { raidNightId: id, raidId, published: true }, select: { personId: true } });
    const already = new Set(nowIn.map((x) => x.personId));
    const clash = others.filter((x) => before?.spots.some((b) => b.personId === x.personId) && !already.has(x.personId));
    if (clash.length) {
      const names = await Promise.all([...new Set(clash.map((x) => x.personId))].map((p) => nameOf(team.guildId, p, tx)));
      throw new LineupRefused("undo_clash", { names: names.map((n) => n || "Someone"), raidIds: [...new Set(clash.map((x) => x.raidId))] });
    }
    // An Undo after the start changes what raiders saw then, so the start's lineup is kept first.
    const startSpots = await startSpotsToSave(tx, night, lineup, now);
    await tx.lineupSpot.deleteMany({ where: { raidNightId: id, raidId, published: true } });
    if (before?.spots.length) {
      await tx.lineupSpot.createMany({ data: before.spots.map((x) => ({ guildId: team.guildId, teamId: team.id, raidNightId: id, raidId, personId: x.personId, group: x.group, slot: x.slot, spec: x.spec, published: true })) });
    }
    const { [raidId]: _gone, ...restUndo } = undos;
    const { [raidId]: _stamp, ...restPublished } = stamps(lineup.raidPublished);
    const raidPublished = before?.stamp ? { ...restPublished, [raidId]: before.stamp } : restPublished;
    const publishedOrder = before ? lineup.publishedOrder : lineup.publishedOrder.filter((r) => r !== raidId);
    const latest = Object.values(raidPublished).map((x) => new Date(x.at)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const { [raidId]: _final, ...raidFinal } = stamps(lineup.raidFinal);
    const updated = await tx.nightLineup.update({
      where: { id: lineup.id },
      data: {
        finalRaidIds: lineup.finalRaidIds.filter((r) => r !== raidId),
        raidFinal,
        lockUndo: restUndo,
        ...(startSpots ? { startSpots } : {}),
        raidPublished,
        publishedOrder,
        publishedAt: latest,
        // Discord follows the Undo: a raid put back is a new publish of it, and a raid raiders no longer see
        // forgets it was posted, so locking it in again waits like a first post (Security review 7).
        publishedVersion: lineup.version + 1,
        ...(before ? {} : { postRaidIds: lineup.postRaidIds.filter((r) => r !== raidId), postedRaidIds: lineup.postedRaidIds.filter((r) => r !== raidId) }),
        version: lineup.version + 1,
        savedAt: now,
        savedById: person?.id ?? null,
      },
    });
    const raids = sheetList.map((r) => r.id);
    const rows = await tx.lineupSpot.findMany({ where: { raidNightId: id, raidId: { in: raids } }, select: { raidId: true, personId: true, group: true, slot: true, spec: true, published: true } });
    const raidStatus = raidStates(raids, updated.publishedOrder, rows.filter((r) => !r.published), rows.filter((r) => r.published));
    return {
      result: { version: updated.version, state: nightState(updated, raidStatus), savedAt: now, publishedAt: updated.publishedAt, published: [], raidStatus, final: updated.finalRaidIds.filter((r) => raids.includes(r)) },
      entry: { action: "lineup.undoLock", guildId: team.guildId, teamId: team.id, subjectIds: [], targetIds: [id, lineup.id, raidId], change: { raid: raidId, restored: before ? "earlier" : "none", version: updated.version } },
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
  /** The raid's subs, in order (slot is their place); none for a one-boss raid. */
  subs: PublishedSpot[];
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
    ...(() => {
      const drawn: PublishedSpot[] = stored.map((s) => {
      const p = byPerson.get(s.personId);
      if (!p || p.state !== "IN" || forgotten.has(s.personId)) return { group: s.group, slot: s.slot, person: null };
      const q = p.person;
      const off = s.spec === "OFF" && !!q.offSpec;
      return {
        group: s.group,
        slot: s.slot,
        person: { name: q.name, wowClass: q.wowClass, type: q.type, lead: levels(q.discordId), role: q.role, spec: q.spec, offRole: q.offRole, offSpec: q.offSpec, spec_: off ? "OFF" : "MAIN", me: s.personId === viewer },
      };
      });
      return { spots: drawn.filter((s) => !isSub(s)), subs: raid.subs ? drawn.filter(isSub) : [] };
    })(),
    ...(await (async () => {
      const own = stamps(night.lineup!.raidPublished)[raidId];
      return own
        ? { publishedAt: new Date(own.at), publishedBy: await nameOf(night.guildId, own.byId) }
        : { publishedAt: night.lineup!.publishedAt!, publishedBy: await nameOf(night.guildId, night.lineup!.publishedById) };
    })()),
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
  mine: { card: string; raidId: string | null; raid: string | null; group: number | null; os: string | null; state: "placed" | "sub" | "not_placed" | "no_lineup" }[] | null;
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
  // A raid published with nobody placed in it has no lineup to view (subs alone aren't one), though its subs still hear they're subs.
  const withSpots = publishedIds.filter((id) => spots.some((s) => s.raidId === id));
  publishedIds = publishedIds.filter((id) => spots.some((s) => s.raidId === id && !isSub(s)));
  const viewerIn = viewerPersonId ? [viewerPersonId] : [];
  const { byPerson } = await nightPeople(night, [...new Set([...spots.map((s) => s.personId), ...viewerIn])], now);
  const toFill = officer ? spots.filter((s) => !isSub(s) && byPerson.get(s.personId)?.state !== "IN").length : null;
  let mine: NightLineupSummary["mine"] = null;
  if (viewerPersonId && withSpots.length && byPerson.get(viewerPersonId)?.state === "IN") {
    const order = night.lineup.raidOrder.length ? night.lineup.raidOrder : night.lineup.publishedOrder;
    const whole = wholeCards(raids, order, night.lineup.publishedOrder);
    const cards = lineupCards(raids.filter((r) => withSpots.includes(r.id)), night.lineup.publishedOrder);
    const me = byPerson.get(viewerPersonId)!.person;
    // A card with a raid still unpublished says only where they're placed, never "not placed".
    mine = cards.flatMap((c) => {
      const cardSpots = spots.filter((s) => c.raidIds.includes(s.raidId));
      const spot = cardSpots.find((s) => s.personId === viewerPersonId);
      if (!spot && !c.raidIds.every((r) => whole.has(r))) return [];
      // A card with only subs is no lineup: only its subs hear of it.
      if (!spot && !cardSpots.some((s) => !isSub(s))) return [];
      const raid = spot ? raids.find((r) => r.id === spot.raidId)! : null;
      const sub = !!spot && isSub(spot);
      const os = !sub && spot?.spec === "OFF" && me.offSpec ? me.offSpec : null;
      return {
        card: c.name,
        // No link to a raid with nobody placed: it has no lineup page.
        raidId: raid && publishedIds.includes(raid.id) ? raid.id : null,
        raid: raid?.name ?? null,
        group: spot && !sub ? spot.group : null,
        os,
        state: sub ? ("sub" as const) : spot ? ("placed" as const) : cardSpots.some((s) => !isSub(s)) ? ("not_placed" as const) : ("no_lineup" as const),
      };
    });
    if (!mine.length) mine = null;
  }
  let state: LineupState | null = null;
  if (officer) {
    const ids = raids.map((r) => r.id);
    const rows = await prisma.lineupSpot.findMany({ where: { raidNightId, raidId: { in: ids } } });
    state = nightState(night.lineup, raidStates(ids, night.lineup.publishedOrder, rows.filter((r) => !r.published), rows.filter((r) => r.published)));
  }
  return { publishedRaidIds: publishedIds, state, toFill, unpublished: await unpublishedHere(publishedIds), mine };
}

export { checkAccess };

/**
 * A raid's subs on a night, in their order: the draft's, or with `published`
 * what raiders see. Person ids only, for other parts of core (Who was in
 * reads the published ones); callers check access themselves.
 */
export async function raidSubs(raidNightId: string, raidId: string, published: boolean, db: Tx | typeof prisma = prisma): Promise<{ personId: string; slot: number }[]> {
  return db.lineupSpot.findMany({ where: { raidNightId, raidId, published, group: SUB_GROUP }, orderBy: { slot: "asc" }, select: { personId: true, slot: true } });
}
