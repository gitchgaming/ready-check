import { prisma } from "./db.js";
import { actingPerson, authorize, checkAccess, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited, NothingToChange } from "./teams.js";
import { bossTotal, raidNames } from "./raidInstances.js";
import { countedPlaces, freelancerCheck, placeAt, whosIn } from "./nightRoster.js";
import { lockNights, lockRaid, lockTeamForRaids, teamOf } from "./raidNights.js";
import type { WowClass } from "./generated/prisma/client.js";

// Who's already saved (lockout planning, Part 2; the owner approved it
// 2027-01-01, `/mnt/project-files/lockout-planning/saved-mvp/`). A kill is
// what saves you: after a night on which a raid killed at least one boss,
// every character who was in it is saved to that raid until the reset, and
// can't go into another copy of the same instance that lockout, on any of
// the guild's teams. Saves are per character: an alt on the alt team is a
// different character.
//
// Who was in a raid on a night is its lineup there (the published spots, or
// the draft while it has none) until an officer changes the list; then it's
// the RaidRunPlayer rows, each with the character they played then. The list
// can hold more than the raid's size, for people rotated on bosses, and
// anyone there for even one kill stays in it. A night counts as a kill when
// its bosses down go up from the night before. The raid's subs that night
// (LineupSpot group 0) are listed unticked. Warcraft Logs will later write rows
// with source LOGS. Behind raid.manage, like the result it sits under.

export const SAVE_REFUSALS = {
  not_found: "That raid or night doesn't exist any more.",
  not_started: "That night hasn't started yet.",
  no_result: "Fill in the raid's bosses for that night first.",
  raid_cancelled: "That raid was cancelled, so nobody was in it.",
  night_cancelled: "That night was cancelled, so nobody was in its raids.",
  saved_elsewhere: "Someone on the list is saved to another copy of this raid this lockout.",
  not_member: "Someone on the list isn't in the guild.",
  too_many: "That's more people than one raid can have had.",
  bad_request: "That list couldn't be read.",
  stale: "Someone changed that since. The page now shows who's in.",
  other_copy: "They're in another copy of this raid that night. Move them from there.",
} as const;
export type SaveRefusalCode = keyof typeof SAVE_REFUSALS;

export class SaveRefused extends Error {
  constructor(
    readonly code: SaveRefusalCode,
    /** For saved_elsewhere: who, and which raid they're saved to ("Éldra Vale: Hyjal Summit 2"). */
    readonly names: string[] = [],
  ) {
    super(SAVE_REFUSALS[code]);
    this.name = "SaveRefused";
  }
}

/** The most people one raid's Who was in may list: two full 40s, far past any rotation. */
export const WHO_MAX = 80;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL = "00000000-0000-0000-0000-000000000000";
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id.toLowerCase() : NIL);
export type Db = Tx | typeof prisma;

/** The character someone played on a team's night: their roster main then, or for a Freelancer, their character claimed in the guild. */
export interface Played {
  personId: string;
  characterId: string | null;
  name: string | null;
  wowClass: WowClass | null;
  spec: string | null;
}

/** What each person played at `at` on a team: the main that covered the moment (or the active one), else their oldest live character claimed in the guild. Forgotten people have no name. */
export async function playedAs(db: Db, guildId: string, teamId: string, personIds: readonly string[], at: Date): Promise<Map<string, Played>> {
  const ids = [...new Set(personIds)];
  const result = new Map<string, Played>();
  if (ids.length === 0) return result;
  const places = await db.teamMember.findMany({
    where: { teamId, personId: { in: ids } },
    orderBy: { addedAt: "desc" },
    include: { characters: { where: { isMain: true }, orderBy: { addedAt: "desc" }, include: { character: { include: { specs: true } } } } },
  });
  const covering = await db.teamMember.findMany({ where: { teamId, personId: { in: ids }, ...placeAt(at) }, select: { id: true } });
  const covers = new Set(covering.map((p) => p.id));
  const people = await db.person.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      forgottenAt: true,
      characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true, claims: { where: { guildId }, select: { characterId: true } } } },
    },
  });
  for (const person of people) {
    const mine = places.filter((p) => p.personId === person.id);
    const place = mine.find((p) => covers.has(p.id)) ?? mine[0];
    const main = place
      ? ((place.characters.find((c) => c.addedAt <= at && (!c.endedAt || c.endedAt > at)) ?? place.characters.find((c) => c.endedAt === null) ?? place.characters[0])?.character ?? null)
      : null;
    const character = main ?? person.characters.find((c) => c.claims.length > 0) ?? null;
    const spec = character?.specs.find((s) => s.slot === "MAIN");
    const forgotten = person.forgottenAt !== null;
    result.set(person.id, {
      personId: person.id,
      characterId: character?.id ?? null,
      name: character && !forgotten ? `${character.firstName} ${character.lastName}` : null,
      wowClass: forgotten ? null : (character?.class ?? null),
      spec: forgotten ? null : (spec?.spec ?? null),
    });
  }
  return result;
}

/**
 * The spots a raid's list reads on a night: its published rows there, or its draft while none are published.
 * `publishedOnly` (a raider reading it) never falls back to a draft, which only officers see.
 */
async function listSpots(db: Db, raidNightId: string, raidId: string, publishedOnly = false) {
  const spots = await db.lineupSpot.findMany({ where: { raidNightId, raidId }, select: { personId: true, published: true, group: true, slot: true }, orderBy: [{ group: "asc" }, { slot: "asc" }] });
  const published = spots.filter((s) => s.published);
  return published.length > 0 || publishedOnly ? published : spots;
}

/** The people in a raid's lineup on a night (placed spots, group 1 and up; subs are group 0), published or else draft. */
export async function lineupPeople(db: Db, raidNightId: string, raidId: string, publishedOnly = false): Promise<string[]> {
  return [...new Set((await listSpots(db, raidNightId, raidId, publishedOnly)).filter((s) => s.group > 0).map((s) => s.personId))];
}

/** A raid's subs on a night, in their order, from the same rows as lineupPeople: listed in Who was in, unticked. */
export async function subPeople(db: Db, raidNightId: string, raidId: string, publishedOnly = false): Promise<string[]> {
  return [...new Set((await listSpots(db, raidNightId, raidId, publishedOnly)).filter((s) => s.group === 0).map((s) => s.personId))];
}

/** Why someone in a lineup wasn't there: called out, marked, or not in that night at all. */
export type Away = "CALLED_OUT" | "NO_SHOW" | "EXCUSED" | "NOT_IN";

/**
 * Who was there on a started night, by person: the team's who were in (who
 * didn't call out, or signed up on an Optional night) and the Freelancers
 * brought in or signed up, less anyone marked No-show or Excused. `freelancers`
 * is those Freelancers, whom Who was in may add.
 */
export async function thereOn(db: Db, raidNightId: string): Promise<{ there: Set<string>; freelancers: string[]; away: (personId: string) => Away | null }> {
  const night = await db.raidNight.findUnique({
    where: { id: raidNightId },
    select: {
      guildId: true,
      teamId: true,
      kind: true,
      startsAt: true,
      callOuts: { where: { endedAt: null }, select: { teamMemberId: true } },
      signUps: { where: { endedAt: null }, select: { personId: true, broughtInAt: true } },
      nightMarks: { select: { personId: true, mark: true } },
    },
  });
  if (!night) return { there: new Set(), freelancers: [], away: () => "NOT_IN" };
  const places = await countedPlaces(night.teamId, night.guildId, night.startsAt, db);
  const counted = new Map(places.map((p) => [p.teamMemberId, p.personId]));
  const free = await freelancerCheck(db, night.guildId, night.signUps.map((u) => u.personId));
  const who = whosIn({ kind: night.kind, callOuts: night.kind === "MANDATORY" ? night.callOuts : [], signUps: night.signUps }, counted, (id) => free(id, night.startsAt));
  const mandatory = night.kind === "MANDATORY";
  const freelancers = mandatory ? who.broughtIn : who.freelancers;
  const marked = new Set(night.nightMarks.map((m) => m.personId));
  const there = new Set([...(mandatory ? who.in : who.signedUp).map((id) => counted.get(id)!), ...freelancers].filter((id) => !marked.has(id)));
  const marks = new Map(night.nightMarks.map((m) => [m.personId, m.mark]));
  const out = new Set(who.out.map((id) => counted.get(id)!));
  const away = (personId: string): Away | null => (there.has(personId) ? null : (marks.get(personId) ?? (out.has(personId) ? "CALLED_OUT" : "NOT_IN")));
  return { there, freelancers: freelancers.filter((id) => !marked.has(id)), away };
}

/** As `defaultWho`, from the published lineup only: what raiders may read, so a draft never shows through. */
async function defaultWhoPublished(db: Db, raidNightId: string, raidId: string): Promise<string[]> {
  const { there } = await thereOn(db, raidNightId);
  return (await lineupPeople(db, raidNightId, raidId, true)).filter((id) => there.has(id));
}

/** Who was in a raid on a night until an officer says otherwise: its lineup, less anyone who wasn't there. */
export async function defaultWho(db: Db, raidNightId: string, raidId: string): Promise<string[]> {
  const { there } = await thereOn(db, raidNightId);
  return (await lineupPeople(db, raidNightId, raidId)).filter((id) => there.has(id));
}

type RunForSaves = {
  id: string;
  raidId: string;
  raidNightId: string;
  bossesDown: number | null;
  whoSetAt: Date | null;
  night: { startsAt: Date };
  players: { personId: string; characterId: string | null }[];
};

/** The runs of one raid on which a boss died: bosses down went up from the nights before it. */
export function killRuns<R extends { bossesDown: number | null; night: { startsAt: Date } }>(runs: readonly R[]): R[] {
  let best = 0;
  const kills: R[] = [];
  for (const run of [...runs].sort((a, b) => a.night.startsAt.getTime() - b.night.startsAt.getTime())) {
    if (run.bossesDown === null) continue;
    if (run.bossesDown > best) kills.push(run);
    best = Math.max(best, run.bossesDown);
  }
  return kills;
}

/** Who was in each run, as people with the character they played: stored rows once an officer set them, else the lineup then. */
async function whoOf(db: Db, guildId: string, teamId: string, runs: readonly RunForSaves[], publishedOnly = false): Promise<Map<string, { personId: string; characterId: string | null }[]>> {
  const result = new Map<string, { personId: string; characterId: string | null }[]>();
  for (const run of runs) {
    if (run.whoSetAt) {
      // A no-show or excused is never saved, even on a list changed by hand before (UX's started-night page).
      const marked = new Set((await db.nightMark.findMany({ where: { raidNightId: run.raidNightId }, select: { personId: true } })).map((m) => m.personId));
      result.set(run.id, run.players.filter((p) => !marked.has(p.personId)));
      continue;
    }
    const people = publishedOnly ? await defaultWhoPublished(db, run.raidNightId, run.raidId) : await defaultWho(db, run.raidNightId, run.raidId);
    const played = await playedAs(db, guildId, teamId, people, run.night.startsAt);
    result.set(run.id, people.map((personId) => ({ personId, characterId: played.get(personId)?.characterId ?? null })));
  }
  return result;
}

/** One save: a character saved to a raid this lockout, and who they are. */
export interface Save {
  characterId: string;
  personId: string;
  raidId: string;
  /** The night of the kill that saved them, where Who was in can say otherwise. */
  raidNightId: string;
  teamId: string;
  instance: string;
  /** "Hyjal Summit 2", with the team's name when it's another team's ("Hyjal Summit 2 · Alt Raid"), against `forTeamId`. */
  raidName: string;
}

/**
 * Every save in a guild's lockout, optionally for one instance: the
 * characters who were in a raid on a night it killed a boss. A removed raid
 * saves nobody. `forTeamId` is the team asking, so another team's raids say
 * whose they are.
 */
export async function lockoutSaves(db: Db, guildId: string, weekStart: Date, opts: { instance?: string; forTeamId?: string; lineupOf?: string; /** Raiders: lists from published lineups only (or set by hand). */ publishedOnly?: boolean } = {}): Promise<Save[]> {
  const raids = await db.raid.findMany({
    where: { guildId, weekStart, removedAt: null, ...(opts.instance ? { instance: opts.instance } : {}), runs: { some: { bossesDown: { gt: 0 } } } },
    select: {
      id: true,
      teamId: true,
      instance: true,
      size: true,
      title: true,
      number: true,
      team: { select: { name: true } },
      runs: { select: { id: true, raidId: true, raidNightId: true, bossesDown: true, whoSetAt: true, night: { select: { startsAt: true } }, players: { select: { personId: true, characterId: true } } } },
    },
  });
  const named = new Map(raidNames(raids).map((r) => [r.raid.id, r.name]));
  const saves: Save[] = [];
  for (const raid of raids) {
    const kills = killRuns(raid.runs);
    const who = await whoOf(db, guildId, raid.teamId, kills, opts.publishedOnly);
    const seen = new Set<string>();
    const name = `${named.get(raid.id)!}${opts.forTeamId && raid.teamId !== opts.forTeamId ? ` · ${raid.team.name}` : ""}`;
    for (const run of kills) {
      // `lineupOf`'s own lineup doesn't save anyone against itself: people who traded raids on
      // the night can be swapped there after the fact (QA S2). A list an officer set still does.
      if (run.raidNightId === opts.lineupOf && !run.whoSetAt) continue;
      for (const p of who.get(run.id)!) {
        if (!p.characterId || seen.has(p.characterId)) continue;
        seen.add(p.characterId);
        saves.push({ characterId: p.characterId, personId: p.personId, raidId: raid.id, raidNightId: run.raidNightId, teamId: raid.teamId, instance: raid.instance, raidName: name });
      }
    }
  }
  return saves;
}

/** A raid's saves: the characters saved to it, each once. */
export async function savesOf(raidId: string, db: Db = prisma): Promise<Save[]> {
  const raid = await db.raid.findUnique({ where: { id: raidId }, select: { guildId: true, weekStart: true, instance: true, teamId: true } });
  if (!raid) return [];
  return (await lockoutSaves(db, raid.guildId, raid.weekStart, { instance: raid.instance, forTeamId: raid.teamId })).filter((s) => s.raidId === raidId);
}

export type WhoFrom =
  /** In the raid's lineup that night. */
  | "LINEUP"
  /** One of the raid's subs that night: unticked until an officer ticks them. */
  | "SUB"
  /** Added by an officer. */
  | "ADDED"
  /** On the team that night, not listed: one an officer may add. */
  | "TEAM";

export interface WhoPerson {
  /** Their guild membership: what the list sends back. */
  key: string;
  name: string | null;
  wowClass: WowClass | null;
  spec: string | null;
  from: WhoFrom;
  /** Ticked: they were in. */
  in: boolean;
  /** Ticked when it goes back to the lineup: in it and there that night. */
  usual: boolean;
  /** In the lineup but not there that night, and why: they start unticked. */
  away: Away | null;
  /** Saved to another copy of this instance this lockout, by this character: they can't be ticked here. */
  savedTo: string | null;
}

export interface WhoWasIn {
  raidId: string;
  raidNightId: string;
  /** "Hyjal Summit 2". */
  name: string;
  size: number;
  /** A boss died in it that night, so the ticked people are saved. */
  kill: boolean;
  /** An officer changed the list; false while it's the lineup. */
  edited: boolean;
  /** The lineup in its order, then the subs, then ones an officer added; `in` says who's ticked. */
  people: WhoPerson[];
  /** The team's people that night who aren't listed, A to Z: "+ Add someone from the team". */
  others: WhoPerson[];
}

export async function loadRun(db: Db, raidId: string, raidNightId: string) {
  const raid = await db.raid.findUnique({
    where: { id: raidId },
    select: {
      id: true,
      guildId: true,
      teamId: true,
      weekStart: true,
      instance: true,
      size: true,
      title: true,
      number: true,
      removedAt: true,
      cancelledAt: true,
      runs: { select: { id: true, raidId: true, raidNightId: true, bossesDown: true, whoSetAt: true, night: { select: { startsAt: true } }, players: { select: { personId: true, characterId: true } } } },
    },
  });
  if (!raid || raid.removedAt) throw new SaveRefused("not_found");
  const night = await db.raidNight.findUnique({ where: { id: raidNightId }, select: { id: true, teamId: true, startsAt: true, removedAt: true, cancelledAt: true } });
  if (!night || night.teamId !== raid.teamId || night.removedAt) throw new SaveRefused("not_found");
  if (night.startsAt > new Date()) throw new SaveRefused("not_started");
  // The list can be set before any bosses are in (UX's started-night page): a raid still on its
  // night has no run row until then, and reads as one not filled in.
  const found = raid.runs.find((r) => r.raidNightId === raidNightId);
  const here = await db.raid.findFirst({ where: { id: raidId, raidNightId }, select: { id: true } });
  if (!found && !here) throw new SaveRefused("not_found");
  const run: RunForSaves = found ?? { id: "", raidId, raidNightId, bossesDown: null, whoSetAt: null, night: { startsAt: night.startsAt }, players: [] };
  return { raid, night, run };
}

/**
 * A raid's Who was in for one night it's on or ran on, once the night has started. Officers (raid.manage) also get
 * who could be added, and the draft lineup while none is published. The guild's members who may see the night
 * (night.view) read it too (the owner, 2027-01-02: attendance is the guild's to see), from the published lineup only
 * and with no one to add.
 */
export async function whoWasIn(directory: MemberDirectory, actor: Actor, input: { raidId: unknown; raidNightId: unknown }): Promise<WhoWasIn> {
  const raidId = asUuid(input.raidId);
  const raidNightId = asUuid(input.raidNightId);
  const teamId = await teamOf("raid", raidId).catch(() => {
    throw new SaveRefused("not_found");
  });
  const manage = await checkAccess(directory, actor, "raid.manage", { teamId });
  if (!manage) await authorize(directory, actor, "night.view", { teamId });
  const { raid, night, run } = await loadRun(prisma, raidId, raidNightId);
  const lineup = await lineupPeople(prisma, raidNightId, raidId, !manage);
  const subs = (await subPeople(prisma, raidNightId, raidId, !manage)).filter((id) => !lineup.includes(id));
  const { there, freelancers, away } = await thereOn(prisma, raidNightId);
  const usual = new Set(lineup.filter((id) => there.has(id)));
  const listed = run.whoSetAt ? run.players.map((p) => p.personId) : [...usual];
  const team = [...new Set([...(await countedPlaces(raid.teamId, raid.guildId, night.startsAt)).map((p) => p.personId), ...freelancers])];
  const everyone = [...new Set([...lineup, ...subs, ...listed, ...team])];
  const played = await playedAs(prisma, raid.guildId, raid.teamId, everyone, night.startsAt);
  // A stored row keeps the character it was saved with.
  for (const p of run.whoSetAt ? run.players : []) {
    const now = played.get(p.personId);
    if (now && p.characterId !== now.characterId) played.set(p.personId, { ...now, characterId: p.characterId });
  }
  // Where else people are saved reads drafts too (a kill with only a draft lineup), so only officers get it (Security).
  const elsewhere = new Map(
    manage ? (await lockoutSaves(prisma, raid.guildId, raid.weekStart, { instance: raid.instance, forTeamId: raid.teamId })).filter((s) => s.raidId !== raid.id).map((s) => [s.characterId, s.raidName]) : [],
  );
  const members = await prisma.guildMember.findMany({ where: { guildId: raid.guildId, personId: { in: everyone } }, select: { id: true, personId: true } });
  const keyOf = new Map(members.map((m) => [m.personId, m.id]));
  const ticked = new Set(listed);
  const lineupSet = new Set([...lineup, ...subs]);
  const person = (personId: string, from: WhoFrom): WhoPerson | null => {
    const key = keyOf.get(personId);
    if (!key) return null;
    const p = played.get(personId);
    return { key, name: p?.name ?? null, wowClass: p?.wowClass ?? null, spec: p?.spec ?? null, from, in: ticked.has(personId), usual: usual.has(personId), away: from === "LINEUP" ? away(personId) : null, savedTo: (p?.characterId && elsewhere.get(p.characterId)) || null };
  };
  const people = [...lineup.map((id) => person(id, "LINEUP")), ...subs.map((id) => person(id, "SUB")), ...listed.filter((id) => !lineupSet.has(id)).map((id) => person(id, "ADDED"))].filter((p): p is WhoPerson => p !== null);
  const shown = new Set([...lineup, ...subs, ...listed]);
  const others = (manage ? team : [])
    .filter((id) => !shown.has(id))
    .map((id) => person(id, "TEAM"))
    .filter((p): p is WhoPerson => p !== null)
    .sort((a, b) => (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff"));
  const kill = killRuns(raid.runs).some((r) => r.id === run.id);
  return { raidId, raidNightId, name: raidNames([raid])[0]!.name, size: raid.size, kill, edited: run.whoSetAt !== null, people, others };
}

/**
 * Sets who was in a raid on a night: `keys` are guild memberships, or null to
 * go back to the lineup. Each is stored with the character they played then.
 * Refuses anyone whose character is saved to another copy of the instance
 * this lockout (the game wouldn't have let them in). Officers (raid.manage).
 */
export async function setWhoWasIn(directory: MemberDirectory, actor: Actor, input: { raidId: unknown; raidNightId: unknown; keys: unknown }): Promise<WhoWasIn> {
  const raidId = asUuid(input.raidId);
  const raidNightId = asUuid(input.raidNightId);
  const teamId = await teamOf("raid", raidId).catch(() => {
    throw new SaveRefused("not_found");
  });
  await authorize(directory, actor, "raid.manage", { teamId });
  const raw = input.keys;
  if (raw !== null && (!Array.isArray(raw) || raw.some((k) => typeof k !== "string" || !UUID.test(k)))) throw new SaveRefused("bad_request");
  const keys = raw === null ? null : [...new Set((raw as string[]).map((k) => k.toLowerCase()))];
  if (keys && keys.length > WHO_MAX) throw new SaveRefused("too_many");
  await audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    await lockNights(tx, [raidNightId]);
    await lockRaid(tx, raidId);
    const { raid, night, run } = await loadRun(tx, raidId, raidNightId);
    // As setRaidResult: a cancelled raid, or a raid on a cancelled night with nothing kept from before, had nobody in
    // it, and setting a list would make a run that counts the night as held.
    if (raid.cancelledAt) throw new SaveRefused("raid_cancelled");
    if (night.cancelledAt && !run.id) throw new SaveRefused("night_cancelled");
    const before = { count: run.whoSetAt ? run.players.length : (await defaultWho(tx, raidNightId, raidId)).length, edited: run.whoSetAt !== null };
    if (keys === null) {
      if (!run.whoSetAt) throw new NothingToChange(null);
      await tx.raidRunPlayer.deleteMany({ where: { runId: run.id } });
      await tx.raidRun.update({ where: { id: run.id }, data: { whoSetAt: null, whoSetById: null } });
      const count = (await defaultWho(tx, raidNightId, raidId)).length;
      return { result: null, entry: { action: "raid.whoWasIn", guildId: team.guildId, teamId, targetIds: [raidId, raidNightId], change: { before, after: { count, edited: false } } } };
    }
    const members = await tx.guildMember.findMany({ where: { id: { in: keys }, guildId: raid.guildId }, select: { id: true, personId: true, status: true } });
    if (members.length !== keys.length) throw new SaveRefused("not_member");
    // Only approved members, except someone in the lineup or already on the
    // list (archived since, say), who may stay.
    const stays = new Set([...run.players.map((p) => p.personId), ...(await lineupPeople(tx, raidNightId, raidId)), ...(await subPeople(tx, raidNightId, raidId))]);
    if (members.some((m) => m.status !== "APPROVED" && !stays.has(m.personId))) throw new SaveRefused("not_member");
    const order = new Map(keys.map((k, i) => [k, i]));
    members.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const personIds = members.map((m) => m.personId);
    await writeListInTx(tx, actor, raid, raidNightId, night.startsAt, run, personIds);
    return {
      result: null,
      entry: { action: "raid.whoWasIn", guildId: team.guildId, teamId, targetIds: [raidId, raidNightId], change: { before, after: { count: personIds.length, edited: true } } },
    };
  });
  return whoWasIn(directory, actor, { raidId, raidNightId });
}

type LoadedRun = Awaited<ReturnType<typeof loadRun>>;

/**
 * Stores a raid's list for a night as set by hand: each person with the character they played then (or the one they
 * were already saved with). Refuses anyone saved to another copy of the instance this lockout, and a list that
 * wouldn't change. Makes the run if the raid has none on the night yet.
 */
export async function writeListInTx(tx: Tx, actor: Actor, raid: LoadedRun["raid"], raidNightId: string, startsAt: Date, run: LoadedRun["run"], personIds: string[]): Promise<void> {
  const played = await playedAs(tx, raid.guildId, raid.teamId, personIds, startsAt);
  // Someone already stored keeps the character they were saved with.
  const kept = new Map(run.players.map((p) => [p.personId, p.characterId]));
  const characterOf = (personId: string) => (kept.has(personId) ? kept.get(personId)! : (played.get(personId)?.characterId ?? null));
  const elsewhere = new Map(
    (await lockoutSaves(tx, raid.guildId, raid.weekStart, { instance: raid.instance, forTeamId: raid.teamId })).filter((s) => s.raidId !== raid.id).map((s) => [s.characterId, s.raidName]),
  );
  // Someone marked No-show or Excused that night is never saved by this list, so they can't clash (Security, PR 136).
  const marked = new Set((await tx.nightMark.findMany({ where: { raidNightId }, select: { personId: true } })).map((m) => m.personId));
  const clashes = personIds.filter((id) => {
    const c = characterOf(id);
    return c !== null && !marked.has(id) && elsewhere.has(c);
  });
  if (clashes.length > 0) throw new SaveRefused("saved_elsewhere", clashes.map((id) => `${played.get(id)?.name ?? "Someone"}: ${elsewhere.get(characterOf(id)!)}`));
  const same = run.whoSetAt !== null && run.players.length === personIds.length && personIds.every((id) => kept.has(id));
  if (same) throw new NothingToChange(null);
  if (!run.id)
    run.id = (
      await tx.raidRun.create({ data: { guildId: raid.guildId, teamId: raid.teamId, raidId: raid.id, raidNightId, weekStart: raid.weekStart, bossTotal: bossTotal(raid.instance) }, select: { id: true } })
    ).id;
  await tx.raidRunPlayer.deleteMany({ where: { runId: run.id } });
  if (personIds.length > 0)
    await tx.raidRunPlayer.createMany({ data: personIds.map((personId) => ({ guildId: raid.guildId, runId: run.id, personId, characterId: characterOf(personId), source: "OFFICER" as const })) });
  await tx.raidRun.update({ where: { id: run.id }, data: { whoSetAt: new Date(), whoSetById: actingPerson(actor)?.id ?? null } });
}

export function saveRefusal(err: unknown): { code: SaveRefusalCode; names: string[] } | undefined {
  return err instanceof SaveRefused ? { code: err.code, names: err.names } : undefined;
}

/** A raid someone is saved to, as a lineup sheet needs it. */
export interface SavedTo {
  raidId: string;
  /** The night whose Who was in saved them. */
  raidNightId: string;
  instance: string;
  raidName: string;
}

/**
 * For a team's night: each person's saves this lockout, by the character
 * they play on that team (the sheet's rule). Someone saved to one copy of an
 * instance can't be placed in another copy of it (`blockedBy`).
 */
export async function savedByPerson(db: Db, night: { id: string; guildId: string; teamId: string; weekStart: Date; startsAt: Date }, personIds: readonly string[]): Promise<Map<string, SavedTo[]>> {
  const result = new Map<string, SavedTo[]>();
  if (personIds.length === 0) return result;
  const saves = await lockoutSaves(db, night.guildId, night.weekStart, { forTeamId: night.teamId, lineupOf: night.id });
  if (saves.length === 0) return result;
  const played = await playedAs(db, night.guildId, night.teamId, personIds, night.startsAt);
  const byCharacter = new Map<string, SavedTo[]>();
  for (const s of saves) byCharacter.set(s.characterId, [...(byCharacter.get(s.characterId) ?? []), { raidId: s.raidId, raidNightId: s.raidNightId, instance: s.instance, raidName: s.raidName }]);
  for (const [personId, p] of played) {
    const list = p.characterId ? byCharacter.get(p.characterId) : undefined;
    if (list) result.set(personId, list);
  }
  return result;
}

/** The other copy of a raid that someone's saves keep them out of, if any. */
export const blockedBy = (saved: readonly SavedTo[] | undefined, raid: { id: string; instance: string }): SavedTo | undefined =>
  saved?.find((s) => s.instance === raid.instance && s.raidId !== raid.id);
