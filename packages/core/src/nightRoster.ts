import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { RAID_ORDER } from "./raidInstances.js";
import { raidOff } from "./raidState.js";
import type { Tx } from "./audit.js";
import type { NightKind, Prisma, SpecRole, TeamMemberType, WowClass } from "./generated/prisma/client.js";

// Piece 6: what a team's own people (and officers) can see of its nights:
// the team's schedule (/schedule) and one night's roster, who's in by class
// and role and who called out, by roster main's name (night.view, the
// team's own people only, never the server). Nothing officers-only is here:
// no notes, review dates or join requests.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000");

export class NightNotFound extends Error {
  constructor() {
    super("That raid night doesn't exist any more.");
    this.name = "NightNotFound";
  }
}

export interface RosterPerson {
  teamMemberId: string;
  type: TeamMemberType;
  /** The roster main's full name; null when they have none on this team. */
  name: string | null;
  wowClass: WowClass | null;
  /** The main's main spec's role; Damage when it has none. */
  role: SpecRole;
  spec: string | null;
  /** The main's off-spec (Dual Spec), if it has one. */
  offRole: SpecRole | null;
  offSpec: string | null;
  /** For mapped-role lookups (the rank mark); never sent to a page or Discord. */
  discordId: string;
  /** Who they are, to match sign-ups; never sent to a page or Discord. */
  personId: string;
}

/** A Freelancer on a night: no place, so they're named by their membership. */
export interface NightFreelancer extends Omit<RosterPerson, "teamMemberId" | "type"> {
  memberId: string;
  type: "FREE_LANCER";
  /** They've left the guild since (only on a night that has started). */
  left: boolean;
}

export interface NightRoster {
  nightId: string;
  teamId: string;
  teamName: string;
  timezone: string;
  startsAt: Date;
  weekly: boolean;
  cancelled: boolean;
  raids: { instance: string; size: number; title: string | null; number: number | null; cancelled: boolean }[];
  in: RosterPerson[];
  out: RosterPerson[];
}

const byName = (a: RosterPerson, b: RosterPerson) => (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") || a.teamMemberId.localeCompare(b.teamMemberId);

/** Every place but one whose Add was undone, which never counts for a night gone by. */
const NOT_UNDONE = { OR: [{ endReason: null }, { endReason: { not: "ADD_UNDONE" } }] } satisfies Prisma.TeamMemberWhereInput;

/** Places that counted at a moment gone by: begun by then, and not ended yet. */
const placeAt = (at: Date) => ({ addedAt: { lte: at }, AND: [{ OR: [{ endedAt: null }, { endedAt: { gt: at } }] }, NOT_UNDONE] });

/** Whether a place covered a started night's start. One made since says nothing about that night. */
export async function coveredStart(tx: Tx, teamMemberId: string, startsAt: Date): Promise<boolean> {
  return (await tx.teamMember.count({ where: { id: teamMemberId, ...placeAt(startsAt) } })) > 0;
}

/**
 * The team's Raiders and Trials who count (approved, not forgotten, active
 * place), with their mains. With `at`, those who counted then, for a night
 * that has started: people who left since are in it, and new ones aren't.
 */
export async function countedPlaces(teamId: string, guildId: string, at?: Date): Promise<(RosterPerson & { left: boolean; placeEnded: boolean })[]> {
  const places = await prisma.teamMember.findMany({
    where: {
      teamId,
      type: { in: ["RAIDER", "TRIAL"] },
      ...(at ? { ...placeAt(at), person: { forgottenAt: null } } : { endedAt: null, person: { forgottenAt: null, guildMembers: { some: { guildId, status: "APPROVED" } } } }),
    },
    include: { person: { select: { discordId: true, teamMembers: { where: { teamId, endedAt: null }, select: { id: true } } } }, characters: { where: { isMain: true }, orderBy: { addedAt: "desc" }, include: { character: { include: { specs: true } } } } },
  });
  return places.map((p) => {
    // Then: the main that covered the moment, or the one they left with. Now: the active one.
    const main = ((at && p.characters.find((c) => c.addedAt <= at && (!c.endedAt || c.endedAt > at))) ?? p.characters.find((c) => c.endedAt === null) ?? (at ? p.characters[0] : undefined))?.character;
    const spec = main?.specs.find((s) => s.slot === "MAIN");
    const off = main?.specs.find((s) => s.slot === "OFF");
    return {
      teamMemberId: p.id,
      type: p.type,
      name: main ? `${main.firstName} ${main.lastName}` : null,
      wowClass: main?.class ?? null,
      role: spec?.role ?? "DAMAGE",
      spec: spec?.spec ?? null,
      offRole: off?.role ?? null,
      offSpec: off?.spec ?? null,
      discordId: p.person.discordId,
      personId: p.personId,
      // Someone taken off and added back has a new place, so they haven't left.
      left: p.endedAt !== null && p.person.teamMembers.length === 0,
      placeEnded: p.endedAt !== null,
    };
  });
}

/** Who counted on each of a team's started nights, as place ids with whose they are: countedPlaces with `at`, for many nights at once. */
export async function countedAt(teamId: string): Promise<(at: Date) => Map<string, string>> {
  const places = await prisma.teamMember.findMany({ where: { teamId, type: { in: ["RAIDER", "TRIAL"] }, person: { forgottenAt: null }, ...NOT_UNDONE }, select: { id: true, personId: true, addedAt: true, endedAt: true } });
  return (at) => new Map(places.filter((p) => p.addedAt <= at && (!p.endedAt || p.endedAt > at)).map((p) => [p.id, p.personId]));
}

/** The guild's Freelancers now: approved, not forgotten, and with no Raider or Trial place on any of its teams. */
export const freelancerWhere = (guildId: string) => ({
  guildId,
  status: "APPROVED" as const,
  person: { forgottenAt: null, teamMembers: { none: { endedAt: null, team: { guildId } } } },
});

/**
 * Whether someone is a Freelancer: approved, not forgotten, and with no
 * Raider or Trial place on any of the guild's live teams. Nothing stores it.
 * With `at` (a night that has started), what counts is the place that covered
 * that moment, and someone who has left since still counts.
 */
export async function freelancerCheck(db: Tx | typeof prisma, guildId: string, personIds: readonly string[]): Promise<(personId: string, at?: Date) => boolean> {
  if (personIds.length === 0) return () => false;
  const people = await db.person.findMany({
    where: { id: { in: [...new Set(personIds)] }, forgottenAt: null, guildMembers: { some: { guildId } } },
    select: {
      id: true,
      guildMembers: { where: { guildId }, select: { status: true } },
      teamMembers: { where: { team: { guildId }, type: { in: ["RAIDER", "TRIAL"] }, ...NOT_UNDONE }, select: { addedAt: true, endedAt: true } },
    },
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  return (personId, at) => {
    const p = byId.get(personId);
    if (!p) return false;
    if (at) return !p.teamMembers.some((t) => t.addedAt <= at && (!t.endedAt || t.endedAt > at));
    return p.guildMembers[0]?.status === "APPROVED" && !p.teamMembers.some((t) => !t.endedAt);
  };
}

export interface NightAnswers {
  kind: NightKind;
  callOuts: readonly { teamMemberId: string }[];
  signUps: readonly { personId: string; broughtInAt: Date | null }[];
}

/** Everyone on a night, once each: places by their id, Freelancers by person. */
export interface WhosIn {
  /** Mandatory: the team's who didn't call out, and who did. */
  in: string[];
  out: string[];
  /** Mandatory: signed-up Freelancers an officer brought in, and those still on the bench. */
  broughtIn: string[];
  bench: string[];
  /** Optional: the team's who signed up, and the Freelancers who did. */
  signedUp: string[];
  freelancers: string[];
}

/**
 * Who's in on a night, the one rule every page and the post count by. A
 * Raider or Trial counts through their place alone, so a sign-up left from
 * before they joined never counts them twice. A switched night keeps its
 * earlier answers, which only count under their own kind; being brought in
 * is read only on Mandatory nights.
 */
export function whosIn(night: NightAnswers, counted: ReadonlyMap<string, string>, isFreelancer: (personId: string) => boolean): WhosIn {
  const placed = new Set(counted.values());
  const free = night.signUps.filter((u) => !placed.has(u.personId) && isFreelancer(u.personId));
  if (night.kind === "MANDATORY") {
    const out = new Set(night.callOuts.map((c) => c.teamMemberId));
    return {
      in: [...counted.keys()].filter((id) => !out.has(id)),
      out: [...counted.keys()].filter((id) => out.has(id)),
      broughtIn: free.filter((u) => u.broughtInAt).map((u) => u.personId),
      bench: free.filter((u) => !u.broughtInAt).map((u) => u.personId),
      signedUp: [],
      freelancers: [],
    };
  }
  const up = new Set(night.signUps.map((u) => u.personId));
  return {
    in: [],
    out: [],
    broughtIn: [],
    bench: [],
    signedUp: [...counted].filter(([, personId]) => up.has(personId)).map(([id]) => id),
    freelancers: free.map((u) => u.personId),
  };
}

/** How a night is counted: `in` has the Freelancers brought in, `signedUp` those who signed up for an Optional one. */
export const countsOf = (w: WhosIn) => ({ in: w.in.length + w.broughtIn.length, out: w.out.length, bench: w.bench.length, signedUp: w.signedUp.length + w.freelancers.length });

/**
 * Freelancers as a night lists them, by their oldest live character in this
 * guild. Someone who has left since has none there, so their oldest live one
 * shows, unless they've been in another guild: then no name, as that
 * character may be one this guild never saw.
 */
export async function freelancerPeople(guildId: string, personIds: readonly string[]): Promise<NightFreelancer[]> {
  if (personIds.length === 0) return [];
  const members = await prisma.guildMember.findMany({
    where: { guildId, personId: { in: [...personIds] } },
    select: {
      id: true,
      personId: true,
      status: true,
      person: {
        select: {
          discordId: true,
          guildMembers: { where: { guildId: { not: guildId } }, select: { id: true }, take: 1 },
          characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true, claims: { where: { guildId }, select: { characterId: true } } } },
        },
      },
    },
  });
  return members.map((m) => {
    const character = m.person.characters.find((c) => c.claims.length > 0) ?? (m.person.guildMembers.length === 0 ? m.person.characters[0] : undefined);
    const spec = character?.specs.find((s) => s.slot === "MAIN");
    const off = character?.specs.find((s) => s.slot === "OFF");
    return {
      memberId: m.id,
      type: "FREE_LANCER",
      name: character ? `${character.firstName} ${character.lastName}` : null,
      wowClass: character?.class ?? null,
      role: spec?.role ?? "DAMAGE",
      spec: spec?.spec ?? null,
      offRole: off?.role ?? null,
      offSpec: off?.spec ?? null,
      discordId: m.person.discordId,
      personId: m.personId,
      left: m.status !== "APPROVED",
    };
  });
}

/** One night's roster: who's in and who called out (night.view on its team). */
export async function nightRoster(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown }): Promise<NightRoster> {
  const id = asUuid(input.raidNightId);
  const night = await prisma.raidNight.findUnique({
    where: { id },
    include: {
      team: { include: { guild: { select: { timezone: true } } } },
      raids: { where: { removedAt: null }, orderBy: RAID_ORDER },
      callOuts: { where: { endedAt: null }, select: { teamMemberId: true } },
    },
  });
  if (!night || night.removedAt) throw new NightNotFound();
  await authorize(directory, actor, "night.view", { teamId: night.teamId });
  const out = new Set((night.kind === "MANDATORY" ? night.callOuts : []).map((c) => c.teamMemberId));
  const people = (await countedPlaces(night.teamId, night.guildId)).sort(byName);
  return {
    nightId: id,
    teamId: night.teamId,
    teamName: night.team.name,
    timezone: night.team.guild.timezone,
    startsAt: night.startsAt,
    weekly: night.teamNightId !== null,
    cancelled: night.cancelledAt !== null,
    raids: night.raids.map((r) => ({ instance: r.instance, size: r.size, title: r.title, number: r.number, cancelled: raidOff(r, night) })),
    in: people.filter((p) => !out.has(p.teamMemberId)),
    out: people.filter((p) => out.has(p.teamMemberId)),
  };
}
