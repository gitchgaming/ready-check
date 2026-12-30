import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { authorize, checkAccess, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited } from "./teams.js";
import { endsAt, lockTeamShare, weekStartOf } from "./raidNights.js";
import { raidNames, instanceName } from "./raidInstances.js";
import type { SpecRole, TeamMemberType, WowClass } from "./generated/prisma/client.js";

// Piece 10, the lineup builder: one sheet for a whole raid night. Officers
// (lineup.manage) place the night's people into each raid's groups of five,
// each spot playing the person's MS or OS, then Save draft (officers only)
// or Publish night (copies the draft for raiders and Discord). The night's
// lineupVersion is the one lock: a save names the version it started from,
// and a save in between makes it "lineup_changed". Raids of one instance
// share a card, and a person has at most one spot per card (instance). The
// night stores the instances' order, which raiders see. Spots stay when
// someone calls out or leaves the team, marked in words until an officer
// moves them. Undo, Fill and the buffs live in the page.

export const LINEUP_REFUSALS = {
  not_found: "That raid night doesn't exist any more.",
  lineup_changed: "This lineup changed since you opened it. Reload it to see the changes.",
  bad_spot: "One of those spots isn't in that raid.",
  not_available: "Someone on the sheet isn't in for this night any more. Reload it to see who is.",
  twice: "Someone has two spots in one instance. A person plays once per instance a night.",
  slot_taken: "Two people are in one spot.",
  bad_spec: "Someone is playing a spec that isn't their MS or OS.",
  nothing_to_publish: "Nobody is placed yet, so there's nothing to publish.",
} as const;
export type LineupRefusalCode = keyof typeof LINEUP_REFUSALS;

export class LineupRefused extends Error {
  constructor(readonly code: LineupRefusalCode) {
    super(LINEUP_REFUSALS[code]);
    this.name = "LineupRefused";
  }
}

/** A Discord lineup post goes up this long before the night starts (or on publish, if later). */
export const POST_BEFORE_MS = 24 * 60 * 60 * 1000;
/** The attendance window on the picked person's card, in lockout weeks. */
export const SIT_WEEKS = 4;
export const SPOTS_MAX = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000");

export interface SpecPick {
  spec: string;
  role: SpecRole;
}

export interface SheetPerson {
  teamMemberId: string;
  name: string;
  firstName: string;
  wowClass: WowClass | null;
  type: TeamMemberType;
  main: SpecPick | null;
  off: SpecPick | null;
  /** IN: available tonight. OUT: called out (or, off-night, not signed up). GONE: no longer on the team. */
  state: "IN" | "OUT" | "GONE";
  /** Officers only: the last SIT_WEEKS lockout weeks. */
  attendance?: SitCard;
}

export interface SitCard {
  sat: number;
  lastSat: Date | null;
  noShows: number;
  lastNoShow: Date | null;
  calledOut: number;
}

export interface SheetRaid {
  id: string;
  instance: string;
  instanceName: string;
  size: number;
  /** "Hyjal Summit 1", or its title. */
  name: string;
  /** "Hyjal Summit 1 (20)" */
  label: string;
  title: string | null;
  cancelled: boolean;
}

export interface Spot {
  raidId: string;
  group: number;
  slot: number;
  teamMemberId: string;
  spec: string;
  offSpec: boolean;
}

export interface LineupSheet {
  night: {
    id: string;
    teamId: string;
    teamName: string;
    guildId: string;
    startsAt: Date;
    endsAt: Date;
    timezone: string;
    kind: "MANDATORY" | "OFF_NIGHT";
    cancelled: boolean;
  };
  version: number;
  /** The instances in the night's order. */
  order: string[];
  raids: SheetRaid[];
  people: SheetPerson[];
  spots: Spot[];
  published: { at: Date; by: string | null; changedSince: boolean } | null;
  /** When the published lineup posts in Discord: 24 hours before the night, or on publish if later. */
  postsAt: Date;
  savedAt: Date | null;
}

/** The night and its live raids, or not_found. */
async function loadNight(id: string) {
  const night = await prisma.raidNight.findUnique({
    where: { id },
    include: {
      team: { include: { guild: { select: { timezone: true } } } },
      raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!night || night.removedAt) throw new LineupRefused("not_found");
  return night;
}

type LoadedNight = Awaited<ReturnType<typeof loadNight>>;

/** The instances in the night's order: the saved order first, then any others by size, largest first. */
export function nightOrder(saved: readonly string[], raids: readonly { instance: string; size: number }[]): string[] {
  const present = [...new Set(raids.map((r) => r.instance))];
  const bySize = [...present].sort((a, b) => (raids.find((r) => r.instance === b)!.size - raids.find((r) => r.instance === a)!.size) || a.localeCompare(b));
  const kept = saved.filter((i, n) => present.includes(i) && saved.indexOf(i) === n);
  return [...kept, ...bySize.filter((i) => !kept.includes(i))];
}

function sheetRaids(night: LoadedNight): SheetRaid[] {
  return raidNames(night.raids).map(({ raid, name, label }) => ({
    id: raid.id,
    instance: raid.instance,
    instanceName: instanceName(raid.instance),
    size: raid.size,
    name,
    label,
    title: raid.title,
    cancelled: !!raid.cancelledAt || !!night.cancelledAt,
  }));
}

/** Everyone tonight's sheet can place: the team's counted Raiders and Trials (off-nights: those signed up), and anyone already placed. */
async function sheetPeople(night: LoadedNight, placedIds: string[]): Promise<SheetPerson[]> {
  const places = await prisma.teamMember.findMany({
    where: {
      teamId: night.teamId,
      OR: [
        { endedAt: null, type: { in: ["RAIDER", "TRIAL"] }, person: { forgottenAt: null, guildMembers: { some: { guildId: night.guildId, status: "APPROVED" } } } },
        { id: { in: placedIds } },
      ],
    },
    include: {
      person: { select: { forgottenAt: true, guildMembers: { where: { guildId: night.guildId }, select: { status: true } } } },
      characters: { where: { endedAt: null, isMain: true }, include: { character: { include: { specs: true } } } },
    },
  });
  const [outs, signUps] = await Promise.all([
    prisma.callOut.findMany({ where: { raidNightId: night.id, endedAt: null }, select: { teamMemberId: true } }),
    prisma.signUp.findMany({ where: { raidNightId: night.id, endedAt: null }, select: { teamMemberId: true } }),
  ]);
  const out = new Set(outs.map((o) => o.teamMemberId));
  const signed = new Set(signUps.map((s) => s.teamMemberId));
  const people = places
    .filter((p) => !p.person.forgottenAt)
    .map((p): SheetPerson => {
      const c = p.characters[0]?.character;
      const main = c?.specs.find((s) => s.slot === "MAIN");
      const off = c?.specs.find((s) => s.slot === "OFF");
      const counted = !p.endedAt && p.type !== "FREE_LANCER" && p.person.guildMembers.some((m) => m.status === "APPROVED");
      const state = !counted ? "GONE" : night.kind === "OFF_NIGHT" ? (signed.has(p.id) ? "IN" : "OUT") : out.has(p.id) ? "OUT" : "IN";
      return {
        teamMemberId: p.id,
        name: c ? `${c.firstName} ${c.lastName}` : "No character",
        firstName: c?.firstName ?? "No character",
        wowClass: c?.class ?? null,
        type: p.type,
        main: main ? { spec: main.spec, role: main.role } : null,
        off: off ? { spec: off.spec, role: off.role } : null,
        state,
      };
    });
  // Off-nights list only those signed up, and anyone placed.
  const placed = new Set(placedIds);
  return people
    .filter((p) => night.kind === "MANDATORY" || p.state === "IN" || placed.has(p.teamMemberId))
    .sort((a, b) => a.name.localeCompare(b.name) || a.teamMemberId.localeCompare(b.teamMemberId));
}

const spotOf = (s: { raidId: string; group: number; slot: number; teamMemberId: string; spec: string; offSpec: boolean }): Spot => ({
  raidId: s.raidId,
  group: s.group,
  slot: s.slot,
  teamMemberId: s.teamMemberId,
  spec: s.spec,
  offSpec: s.offSpec,
});

/** The officers' sheet: the draft (or what was published), everyone they can place, and each person's attendance (lineup.manage). */
export async function lineupSheet(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown }, now = new Date()): Promise<LineupSheet> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new LineupRefused("not_found");
  await authorize(directory, actor, "lineup.manage", { teamId: found.teamId });
  const night = await loadNight(id);
  const rows = await prisma.lineupSpot.findMany({ where: { raidNightId: id, published: false } });
  const spots = rows.map(spotOf);
  const people = await sheetPeople(night, [...new Set(spots.map((s) => s.teamMemberId))]);
  const cards = await sitCards(night.teamId, people.map((p) => p.teamMemberId), now);
  for (const p of people) p.attendance = cards.get(p.teamMemberId);
  return shape(night, spots, people);
}

/** What raiders and Discord see: the published lineup only, with the people placed in it (night.view). Null before Publish night. */
export async function publishedLineup(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown }): Promise<LineupSheet | null> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new LineupRefused("not_found");
  await authorize(directory, actor, "night.view", { teamId: found.teamId });
  return publishedOf(id);
}

/** The published lineup with no access check: for the bot's posts (a system job) and the read routes above. */
export async function publishedOf(raidNightId: string): Promise<LineupSheet | null> {
  const night = await loadNight(raidNightId);
  if (!night.lineupPublishedAt) return null;
  const rows = await prisma.lineupSpot.findMany({ where: { raidNightId, published: true } });
  const spots = rows.map(spotOf);
  const placed = new Set(spots.map((s) => s.teamMemberId));
  const people = (await sheetPeople(night, [...placed])).filter((p) => placed.has(p.teamMemberId));
  return shape(night, spots, people);
}

async function shape(night: LoadedNight, spots: Spot[], people: SheetPerson[]): Promise<LineupSheet> {
  const by = night.lineupPublishedById
    ? await prisma.rosterCharacter.findFirst({
        where: { personId: night.lineupPublishedById, guildId: night.guildId, endedAt: null, isMain: true },
        select: { character: { select: { firstName: true } } },
      })
    : null;
  return {
    night: {
      id: night.id,
      teamId: night.teamId,
      teamName: night.team.name,
      guildId: night.guildId,
      startsAt: night.startsAt,
      endsAt: endsAt(night),
      timezone: night.team.guild.timezone,
      kind: night.kind,
      cancelled: !!night.cancelledAt,
    },
    version: night.lineupVersion,
    order: nightOrder(night.lineupOrder, night.raids),
    raids: sheetRaids(night),
    people,
    spots,
    published: night.lineupPublishedAt ? { at: night.lineupPublishedAt, by: by?.character.firstName ?? null, changedSince: night.lineupPublishedVersion !== night.lineupVersion } : null,
    postsAt: postsAt(night.startsAt, night.lineupPublishedAt),
    savedAt: night.lineupSavedAt,
  };
}

/** When a published lineup posts in Discord: 24 hours before the night, or right away when published after that. */
export function postsAt(startsAt: Date, publishedAt: Date | null): Date {
  const before = new Date(startsAt.getTime() - POST_BEFORE_MS);
  return publishedAt && publishedAt > before ? publishedAt : before;
}

export interface SaveInput {
  raidNightId: unknown;
  version: unknown;
  order: unknown;
  spots: unknown;
  publish?: boolean;
}

export interface SaveResult {
  version: number;
  published: boolean;
  spots: number;
}

/** Save draft, or Publish night (the draft becomes what raiders see), checking the night's version first (lineup.manage). */
export async function saveLineup(directory: MemberDirectory, actor: Actor, input: SaveInput): Promise<SaveResult> {
  const id = asUuid(input.raidNightId);
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new LineupRefused("not_found");
  await authorize(directory, actor, "lineup.manage", { teamId: found.teamId });
  const version = typeof input.version === "number" && Number.isInteger(input.version) ? input.version : -1;
  const wanted = parseSpots(input.spots);
  const order = Array.isArray(input.order) ? input.order.filter((i): i is string => typeof i === "string").slice(0, 20) : [];
  const publish = input.publish === true;
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, found.teamId);
    const locked = await tx.$queryRaw<{ lineupVersion: number }[]>`SELECT "lineupVersion" FROM "RaidNight" WHERE "id" = ${id}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new LineupRefused("not_found");
    if (locked[0]!.lineupVersion !== version) throw new LineupRefused("lineup_changed");
    const night = await loadNightTx(tx, id);
    const existing = await tx.lineupSpot.findMany({ where: { raidNightId: id } });
    await checkSpots(tx, night, wanted, existing);
    if (publish && wanted.length === 0) throw new LineupRefused("nothing_to_publish");
    const raidInstance = new Map(night.raids.map((r) => [r.id, r.instance]));
    const people = new Map(
      (await tx.teamMember.findMany({ where: { id: { in: [...new Set(wanted.map((s) => s.teamMemberId))] } }, select: { id: true, personId: true } })).map((p) => [p.id, p.personId]),
    );
    const rows = (published: boolean) =>
      wanted.map((s) => ({
        guildId: team.guildId,
        teamId: team.id,
        raidNightId: id,
        raidId: s.raidId,
        teamMemberId: s.teamMemberId,
        personId: people.get(s.teamMemberId)!,
        instance: raidInstance.get(s.raidId)!,
        published,
        group: s.group,
        slot: s.slot,
        spec: s.spec,
        offSpec: s.offSpec,
      }));
    await tx.lineupSpot.deleteMany({ where: { raidNightId: id, published: false } });
    await tx.lineupSpot.createMany({ data: rows(false) });
    const next = version + 1;
    const now = new Date();
    if (publish) {
      await tx.lineupSpot.deleteMany({ where: { raidNightId: id, published: true } });
      await tx.lineupSpot.createMany({ data: rows(true) });
    }
    await tx.raidNight.update({
      where: { id },
      data: {
        lineupVersion: next,
        lineupOrder: nightOrder(order, night.raids),
        lineupSavedAt: now,
        ...(publish ? { lineupPublishedAt: now, lineupPublishedById: actor.kind === "person" ? actor.person.id : null, lineupPublishedVersion: next } : {}),
      },
    });
    return {
      result: { version: next, published: publish, spots: wanted.length },
      entry: { action: publish ? "lineup.publish" : "lineup.save", guildId: team.guildId, teamId: team.id, targetIds: [id], change: { spots: wanted.length } },
    };
  });
}

async function loadNightTx(tx: Tx, id: string) {
  const night = await tx.raidNight.findUniqueOrThrow({ where: { id }, include: { raids: { where: { removedAt: null } } } });
  if (night.removedAt) throw new LineupRefused("not_found");
  return night;
}

function parseSpots(raw: unknown): Spot[] {
  if (!Array.isArray(raw) || raw.length > SPOTS_MAX) throw new LineupRefused("bad_spot");
  return raw.map((s) => {
    const o = (s ?? {}) as Record<string, unknown>;
    const int = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : -1);
    const spot = { raidId: asUuid(o.raidId), group: int(o.group, 1, 8), slot: int(o.slot, 1, 5), teamMemberId: asUuid(o.teamMemberId), spec: typeof o.spec === "string" ? o.spec : "", offSpec: false };
    if (spot.group < 0 || spot.slot < 0) throw new LineupRefused("bad_spot");
    return spot;
  });
}

/** Every rule a sheet must keep, checked under the night's lock. Sets each spot's offSpec from the person's specs. */
async function checkSpots(tx: Tx, night: Awaited<ReturnType<typeof loadNightTx>>, spots: Spot[], existing: { teamMemberId: string; spec: string }[]) {
  const raids = new Map(night.raids.map((r) => [r.id, r]));
  const slots = new Set<string>();
  const perInstance = new Set<string>();
  for (const s of spots) {
    const raid = raids.get(s.raidId);
    if (!raid || s.group > raid.size / 5) throw new LineupRefused("bad_spot");
    const slot = `${s.raidId}:${s.group}:${s.slot}`;
    if (slots.has(slot)) throw new LineupRefused("slot_taken");
    slots.add(slot);
    const key = `${raid.instance}:${s.teamMemberId}`;
    if (perInstance.has(key)) throw new LineupRefused("twice");
    perInstance.add(key);
  }
  const ids = [...new Set(spots.map((s) => s.teamMemberId))];
  const places = await tx.teamMember.findMany({
    where: { id: { in: ids }, teamId: night.teamId },
    include: {
      person: { select: { forgottenAt: true, guildMembers: { where: { guildId: night.guildId }, select: { status: true } } } },
      characters: { where: { endedAt: null, isMain: true }, include: { character: { include: { specs: true } } } },
    },
  });
  const outs = new Set((await tx.callOut.findMany({ where: { raidNightId: night.id, endedAt: null }, select: { teamMemberId: true } })).map((o) => o.teamMemberId));
  const signed = new Set((await tx.signUp.findMany({ where: { raidNightId: night.id, endedAt: null }, select: { teamMemberId: true } })).map((o) => o.teamMemberId));
  const kept = new Map<string, Set<string>>();
  for (const e of existing) (kept.get(e.teamMemberId) ?? kept.set(e.teamMemberId, new Set()).get(e.teamMemberId)!).add(e.spec);
  for (const s of spots) {
    const p = places.find((x) => x.id === s.teamMemberId);
    if (!p || p.person.forgottenAt) throw new LineupRefused("not_available");
    const counted = !p.endedAt && p.type !== "FREE_LANCER" && p.person.guildMembers.some((m) => m.status === "APPROVED");
    const available = counted && (night.kind === "OFF_NIGHT" ? signed.has(p.id) : !outs.has(p.id));
    // A spot kept from before (they called out or left since) may stay, but no one new who isn't in is added.
    if (!available && !kept.has(p.id)) throw new LineupRefused("not_available");
    const specs = p.characters[0]?.character.specs ?? [];
    const main = specs.find((x) => x.slot === "MAIN")?.spec;
    const off = specs.find((x) => x.slot === "OFF")?.spec;
    if (s.spec !== main && s.spec !== off && !kept.get(p.id)?.has(s.spec)) throw new LineupRefused("bad_spec");
    s.offSpec = s.spec !== main;
  }
}

/**
 * Sat out, no-shows and call-outs over the last SIT_WEEKS lockout weeks, per
 * place (the picked person's card; officers only). A sit is an instance on
 * a mandatory night held with a published lineup where they were in (not
 * called out, no mark) but placed in none of its raids; off-nights never count.
 */
export async function sitCards(teamId: string, teamMemberIds: string[], now = new Date()): Promise<Map<string, SitCard>> {
  const guild = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { guild: true } });
  const from = DateTime.fromJSDate(weekStartOf(guild.guild, now)).minus({ weeks: SIT_WEEKS - 1 }).toJSDate();
  const nights = await prisma.raidNight.findMany({
    where: { teamId, removedAt: null, cancelledAt: null, kind: "MANDATORY", weekStart: { gte: from }, startsAt: { lte: now }, raids: { some: { removedAt: null, cancelledAt: null } } },
    select: { id: true, startsAt: true, lineupPublishedAt: true, raids: { where: { removedAt: null, cancelledAt: null }, select: { instance: true } } },
  });
  const ids = nights.map((n) => n.id);
  const [places, outs, marks, spots] = await Promise.all([
    prisma.teamMember.findMany({ where: { id: { in: teamMemberIds } }, select: { id: true, addedAt: true, endedAt: true } }),
    prisma.callOut.findMany({ where: { raidNightId: { in: ids }, endedAt: null, teamMemberId: { in: teamMemberIds } }, select: { raidNightId: true, teamMemberId: true } }),
    prisma.nightMark.findMany({ where: { raidNightId: { in: ids }, teamMemberId: { in: teamMemberIds } }, select: { raidNightId: true, teamMemberId: true, mark: true } }),
    prisma.lineupSpot.findMany({ where: { raidNightId: { in: ids }, published: true, teamMemberId: { in: teamMemberIds } }, select: { raidNightId: true, teamMemberId: true, instance: true } }),
  ]);
  const has = (list: { raidNightId: string; teamMemberId: string }[]) => new Set(list.map((x) => `${x.raidNightId}:${x.teamMemberId}`));
  const out = has(outs);
  const mark = new Map(marks.map((m) => [`${m.raidNightId}:${m.teamMemberId}`, m.mark]));
  const placed = new Set(spots.map((s) => `${s.raidNightId}:${s.teamMemberId}:${s.instance}`));
  const cards = new Map<string, SitCard>();
  for (const p of places) {
    const card: SitCard = { sat: 0, lastSat: null, noShows: 0, lastNoShow: null, calledOut: 0 };
    for (const n of nights) {
      if (n.startsAt < p.addedAt || (p.endedAt && n.startsAt > p.endedAt)) continue;
      const k = `${n.id}:${p.id}`;
      const m = mark.get(k);
      if (m === "NO_SHOW") {
        card.noShows++;
        if (!card.lastNoShow || n.startsAt > card.lastNoShow) card.lastNoShow = n.startsAt;
      } else if (out.has(k)) card.calledOut++;
      else if (!m && n.lineupPublishedAt) {
        for (const instance of new Set(n.raids.map((r) => r.instance))) {
          if (placed.has(`${k}:${instance}`)) continue;
          card.sat++;
          if (!card.lastSat || n.startsAt > card.lastSat) card.lastSat = n.startsAt;
        }
      }
    }
    cards.set(p.id, card);
  }
  return cards;
}

/** Whether a place sat a night: in, with a published lineup, and placed in none of its raids (the attendance card's "sat"). */
export async function satNights(teamMemberId: string, nightIds: string[]): Promise<Set<string>> {
  const nights = await prisma.raidNight.findMany({ where: { id: { in: nightIds }, lineupPublishedAt: { not: null } }, select: { id: true } });
  const spots = await prisma.lineupSpot.findMany({ where: { teamMemberId, published: true, raidNightId: { in: nights.map((n) => n.id) } }, select: { raidNightId: true } });
  const placed = new Set(spots.map((s) => s.raidNightId));
  return new Set(nights.map((n) => n.id).filter((id) => !placed.has(id)));
}

/** "Onyxia's Lair: group 4 · Hyjal Summit 1: group 2 (Fury)": a person's published spots on a night, in the night's order (spec only when it isn't their main). */
export async function spotsLine(raidNightId: string, personId: string): Promise<string | null> {
  const night = await prisma.raidNight.findUnique({
    where: { id: raidNightId },
    include: { raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] } },
  });
  if (!night || !night.lineupPublishedAt) return null;
  const spots = await prisma.lineupSpot.findMany({ where: { raidNightId, personId, published: true } });
  if (spots.length === 0) return null;
  const names = new Map(raidNames(night.raids).map((r) => [r.raid.id, r.name]));
  const order = nightOrder(night.lineupOrder, night.raids);
  const raidOrder = (id: string) => night.raids.findIndex((r) => r.id === id);
  return spots
    .sort((a, b) => order.indexOf(a.instance) - order.indexOf(b.instance) || raidOrder(a.raidId) - raidOrder(b.raidId))
    .map((s) => `${names.get(s.raidId)}: group ${s.group}${s.offSpec ? ` (${s.spec})` : ""}`)
    .join(" · ");
}

/** Whether the actor may build lineups for a team (for the pages' buttons). */
export async function mayManageLineups(directory: MemberDirectory, actor: Actor, teamId: string): Promise<boolean> {
  return checkAccess(directory, actor, "lineup.manage", { teamId });
}

/** The lineup refusal's code, or undefined. */
export const lineupRefusal = (err: unknown): LineupRefusalCode | undefined => (err instanceof LineupRefused ? err.code : undefined);

/** "Hyjal Summit 1" → "hyjal-summit-1": the read-only page's stable path part for a raid. */
export const raidSlug = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "raid";

/** The read-only page's address for one raid: /nights/<date>/<raid>, with the team so it never guesses. */
export const lineupPath = (date: string, raidName: string, teamId: string) => `nights/${date}/${raidSlug(raidName)}?team=${teamId}`;

/** A night's local date as the page's path writes it (YYYY-MM-DD in the guild's zone). */
export const nightDate = (startsAt: Date, timezone: string) => DateTime.fromJSDate(startsAt).setZone(timezone).toISODate()!;

/** Finds the night and raid a read-only page's path names on a team (night.view). Null when there's none, or it isn't published. */
export async function lineupByPath(directory: MemberDirectory, actor: Actor, input: { teamId: unknown; date: unknown; raid: unknown }): Promise<{ raidNightId: string; raidId: string; lineup: LineupSheet } | null> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "night.view", { teamId });
  const date = typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : null;
  const slug = typeof input.raid === "string" ? input.raid.slice(0, 80) : "";
  if (!date) return null;
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { guild: { select: { timezone: true } } } });
  if (!team) return null;
  const day = DateTime.fromISO(date, { zone: team.guild.timezone });
  const nights = await prisma.raidNight.findMany({
    where: { teamId, removedAt: null, lineupPublishedAt: { not: null }, startsAt: { gte: day.toJSDate(), lt: day.plus({ days: 1 }).toJSDate() } },
    select: { id: true },
    orderBy: { startsAt: "asc" },
  });
  for (const n of nights) {
    const lineup = await publishedOf(n.id);
    const raid = lineup?.raids.find((r) => raidSlug(r.name) === slug);
    if (lineup && raid) return { raidNightId: n.id, raidId: raid.id, lineup };
  }
  return null;
}
