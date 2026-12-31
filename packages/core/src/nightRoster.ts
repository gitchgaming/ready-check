import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { schedulePostState, type SchedulePostState } from "./raidNights.js";
import { RAID_ORDER } from "./raidInstances.js";
import { raidOff } from "./raidState.js";
import type { SpecRole, TeamMemberType, WowClass } from "./generated/prisma/client.js";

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

/** Places that counted at a moment gone by: begun by then, and not ended yet. */
const placeAt = (at: Date) => ({ addedAt: { lte: at }, OR: [{ endedAt: null }, { endedAt: { gt: at } }] });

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
      // Someone taken off and added back has a new place, so they haven't left.
      left: p.endedAt !== null && p.person.teamMembers.length === 0,
      placeEnded: p.endedAt !== null,
    };
  });
}

/** Who counted on each of a team's started nights, as place ids: countedPlaces with `at`, for many nights at once. */
export async function countedAt(teamId: string): Promise<(at: Date) => Set<string>> {
  const places = await prisma.teamMember.findMany({ where: { teamId, type: { in: ["RAIDER", "TRIAL"] }, person: { forgottenAt: null } }, select: { id: true, addedAt: true, endedAt: true } });
  return (at) => new Set(places.filter((p) => p.addedAt <= at && (!p.endedAt || p.endedAt > at)).map((p) => p.id));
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

/** A team's schedule as the post shows it, plus the viewer's own call-outs (night.view). */
export async function viewSchedule(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: unknown },
): Promise<{ state: SchedulePostState; timezone: string; myOut: Set<string>; onTeam: boolean } | undefined> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "night.view", { teamId });
  const state = await schedulePostState(teamId);
  if (!state) return undefined;
  const person = actor.kind === "person" ? actor.person : undefined;
  const place = person ? await prisma.teamMember.findFirst({ where: { teamId, personId: person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] } } }) : null;
  const ids = [state.next, ...state.coming].filter((n) => n !== undefined).map((n) => n.id);
  const mine = place ? await prisma.callOut.findMany({ where: { teamMemberId: place.id, raidNightId: { in: ids }, endedAt: null }, select: { raidNightId: true } }) : [];
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { guild: { select: { timezone: true } } } });
  return { state, timezone: team.guild.timezone, myOut: new Set(mine.map((m) => m.raidNightId)), onTeam: place !== null };
}
