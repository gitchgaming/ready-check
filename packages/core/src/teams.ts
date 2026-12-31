import { createHash } from "node:crypto";
import { DateTime } from "luxon";
import { FeatureOff, featureOn } from "./features.js";
import { prisma } from "./db.js";
import { authorize, checkAccess, guildStanding, mappedLevels, STANDINGS, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit, type AuditEntry, type Tx } from "./audit.js";
import { cleanGuildName, cleanParagraph, guildNameKey } from "./guilds.js";
import { lockPersonCharacters, releaseNamesInGuild } from "./characters.js";
import { clearBroughtInInTx, endComingSignUpsInTx } from "./callOuts.js";
import { GHOST_LOCK_PATH, GhostsNotAllowed, ghostsAllowed, type Env } from "./ghosts.js";
import type { Character, CharacterSpec, Team, TeamMember, TeamMemberType } from "./generated/prisma/client.js";

// E2 of phase 1: teams, places on them and their rosters. Officers create,
// rename, remove and restore teams; place approved members as Raider, Trial
// or Freelancer; choose their roster characters with one main; and remove
// people from the guild. Locks always go guild row first, then teams (FOR
// SHARE to add or change a place, FOR UPDATE to remove or restore a team,
// in sorted order when there are several), then people (E1's per-person
// lock, in sorted order), so nobody lands on a team while it's being
// removed and no two changes deadlock. The contract is
// /mnt/project-files/rework/e2-teams-rosters-contract.md.

/** A Trial's default review date: this many days after they become a Trial. */
export const TRIAL_REVIEW_DAYS = 28;
const DAY = 24 * 60 * 60 * 1000;
const YEAR = 366 * DAY;
export const REASON_MAX = 200;

export class TeamNameTaken extends Error {
  constructor() {
    super("A team in this guild already has that name.");
    this.name = "TeamNameTaken";
  }
}

export class TeamRemoved extends Error {
  constructor() {
    super("This team was removed.");
    this.name = "TeamRemoved";
  }
}

export class NotApprovedMember extends Error {
  constructor() {
    super("Only approved members can be placed on a team.");
    this.name = "NotApprovedMember";
  }
}

export class AlreadyOnTeam extends Error {
  constructor(readonly teamMemberId: string) {
    super("They're already on this team.");
    this.name = "AlreadyOnTeam";
  }
}

export type RosterRefusal = "empty" | "main-missing" | "not-theirs" | "removed" | "duplicate";
export class InvalidRoster extends Error {
  constructor(readonly reason: RosterRefusal) {
    super(`The roster characters aren't valid (${reason}).`);
    this.name = "InvalidRoster";
  }
}

export class NotATrial extends Error {
  constructor() {
    super("Only a Trial has a review date.");
    this.name = "NotATrial";
  }
}

export class InvalidReviewDate extends Error {
  constructor() {
    super("The review date must be after now and within a year.");
    this.name = "InvalidReviewDate";
  }
}

export class PlaceEnded extends Error {
  constructor() {
    super("This place on the team has ended.");
    this.name = "PlaceEnded";
  }
}

export type RemoveRefusal = "self" | "not-member" | "owner" | "holds-role" | "standing";
export class CannotRemove extends Error {
  constructor(readonly reason: RemoveRefusal) {
    super(`They can't be removed (${reason}).`);
    this.name = "CannotRemove";
  }
}

export class LastTeam extends Error {
  constructor() {
    super("This is the guild's only team. Rename it instead.");
    this.name = "LastTeam";
  }
}

export class InvalidPlaceType extends Error {
  constructor() {
    super("A place on a team is Raider or Trial.");
    this.name = "InvalidPlaceType";
  }
}

/** A character is already the roster main on another of the guild's teams (rule roster_main_per_guild). */
export class MainElsewhere extends Error {
  constructor(
    readonly characterId: string,
    readonly teamName: string,
  ) {
    super("That character is already the main on another of the guild's teams.");
    this.name = "MainElsewhere";
  }
}

/** A button's version no longer matches the place (feature 4): the view redraws from now. */
export class StalePlace extends Error {
  constructor() {
    super("Their place changed since. Here it is now.");
    this.name = "StalePlace";
  }
}
export class InvalidReason extends Error {
  constructor() {
    super(`A reason is at most ${REASON_MAX} characters, with no hidden characters.`);
    this.name = "InvalidReason";
  }
}

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : NIL_UUID);
// A team place is Raider or Trial: a Freelancer belongs to the guild (feature 3).
const TYPES: readonly TeamMemberType[] = ["RAIDER", "TRIAL"];

/** Thrown inside a transaction when nothing would change, so it rolls back: no audit row, no announcement. */
export class NothingToChange<T> extends Error {
  constructor(readonly value: T) {
    super("Nothing to change.");
  }
}

/** Runs an audited change that may turn out to be a no-op. */
export async function audited<T>(actor: Actor, change: (tx: Tx) => Promise<{ result: T; entry: AuditEntry }>): Promise<T> {
  try {
    const { result } = await withAudit(actor, (r: { result: T; entry: AuditEntry }) => r.entry, change);
    return result;
  } catch (err) {
    if (err instanceof NothingToChange) return err.value as T;
    throw err;
  }
}

/** An optional reason: trimmed NFC, up to 200 characters, newlines allowed, no other hidden characters; empty means none. */
export function cleanReason(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") throw new InvalidReason();
  const text = cleanParagraph(raw, REASON_MAX);
  if (text === null) throw new InvalidReason();
  return text;
}

function cleanType(raw: unknown): TeamMemberType {
  if (typeof raw !== "string" || !TYPES.includes(raw as TeamMemberType)) throw new InvalidPlaceType();
  return raw as TeamMemberType;
}

function checkReviewDate(date: Date, now: Date): Date {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new InvalidReviewDate();
  if (date.getTime() <= now.getTime() || date.getTime() > now.getTime() + YEAR) throw new InvalidReviewDate();
  return date;
}

const defaultReview = (now: Date) => new Date(now.getTime() + TRIAL_REVIEW_DAYS * DAY);

/** Locks the team's row for adding or changing a place (FOR SHARE), or for removing or restoring it (FOR UPDATE). */
export async function lockTeam(tx: Tx, teamId: string, mode: "share" | "update"): Promise<Team> {
  const rows =
    mode === "share"
      ? await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Team" WHERE "id" = ${teamId}::uuid FOR SHARE`
      : await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Team" WHERE "id" = ${teamId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new TeamRemoved();
  return tx.team.findUniqueOrThrow({ where: { id: teamId } });
}

/**
 * The guild row, then the team: the order approveRequest and addToTeam use,
 * so removing or restoring a team never deadlocks with them. A team's guild
 * never changes, so it's read before the lock. While several teams is off,
 * the guild row is held FOR NO KEY UPDATE, as createTeam holds it, so the
 * one-team count can't race.
 */
async function lockGuildThenTeam(tx: Tx, teamId: string): Promise<Team> {
  const known = await tx.team.findUnique({ where: { id: teamId }, select: { guildId: true } });
  if (!known) throw new TeamRemoved();
  if (featureOn("multipleTeams")) await lockGuildShare(tx, known.guildId);
  else await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${known.guildId}::uuid FOR NO KEY UPDATE`;
  return lockTeam(tx, teamId, "update");
}

/** Locks every person in sorted order, so two multi-person locks never deadlock. */
async function lockPeople(tx: Tx, personIds: Iterable<string>): Promise<void> {
  for (const id of [...new Set(personIds)].sort()) await lockPersonCharacters(tx, id);
}

// ---------------------------------------------------------------- teams

async function nameIsFree(tx: Tx, guildId: string, nameKey: string, except?: string): Promise<boolean> {
  const clash = await tx.team.findFirst({ where: { guildId, nameKey, removedAt: null, ...(except ? { id: { not: except } } : {}) } });
  return !clash;
}

/** The unique index lost a race: the same answer as core's own check. */
function nameRace(err: unknown): never {
  if (typeof err === "object" && err && "code" in err && (err as { code: string }).code === "P2002") throw new TeamNameTaken();
  throw err;
}

export async function createTeam(directory: MemberDirectory, actor: Actor, input: { guildId: string; name: unknown }): Promise<Team> {
  const guildId = asUuid(input.guildId);
  await authorize(directory, actor, "team.manage", { guildId });
  const name = cleanGuildName(input.name);
  const nameKey = guildNameKey(name);
  return withAudit(
    actor,
    (team: Team) => ({ action: "team.create", guildId, teamId: team.id, targetIds: [team.id], texts: [{ kind: "teamName", text: name }] }),
    async (tx) => {
      if (!featureOn("multipleTeams")) {
        // One live team per guild while several teams are switched off; the
        // guild row's lock makes two racing creates take turns.
        await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${guildId}::uuid FOR NO KEY UPDATE`;
        if ((await tx.team.count({ where: { guildId, removedAt: null } })) > 0) throw new FeatureOff("multipleTeams");
      }
      if (!(await nameIsFree(tx, guildId, nameKey))) throw new TeamNameTaken();
      return tx.team.create({ data: { guildId, name, nameKey } });
    },
  ).catch(nameRace);
}

export async function renameTeam(directory: MemberDirectory, actor: Actor, teamId: string, rawName: unknown): Promise<Team> {
  const id = asUuid(teamId);
  await authorize(directory, actor, "team.manage", { teamId: id });
  const name = cleanGuildName(rawName);
  const nameKey = guildNameKey(name);
  return audited(actor, async (tx) => {
    const team = await lockTeam(tx, id, "update");
    if (team.removedAt) throw new TeamRemoved();
    if (team.name === name) throw new NothingToChange(team);
    if (!(await nameIsFree(tx, team.guildId, nameKey, id))) throw new TeamNameTaken();
    const result = await tx.team.update({ where: { id }, data: { name, nameKey } });
    return {
      result,
      entry: {
        action: "team.rename",
        guildId: team.guildId,
        teamId: id,
        targetIds: [id],
        texts: [{ kind: "teamNameBefore", text: team.name }, { kind: "teamName", text: name }],
      },
    };
  }).catch(nameRace);
}

/** How many active places removing the team would end, for the page to ask first. */
export async function previewRemoveTeam(directory: MemberDirectory, actor: Actor, teamId: string): Promise<{ places: number }> {
  const id = asUuid(teamId);
  await authorize(directory, actor, "team.remove", { teamId: id });
  const team = await prisma.team.findUniqueOrThrow({ where: { id } });
  if (team.removedAt) throw new TeamRemoved();
  return { places: await prisma.teamMember.count({ where: { teamId: id, endedAt: null } }) };
}

/** Removes a team, softly, ending every active place on it with its roster rows. Removing a removed team does nothing. */
export async function removeTeam(directory: MemberDirectory, actor: Actor, teamId: string): Promise<{ places: number }> {
  const id = asUuid(teamId);
  await authorize(directory, actor, "team.remove", { teamId: id });
  const by = actorPersonId(actor);
  return audited(actor, async (tx) => {
    const team = await lockGuildThenTeam(tx, id);
    if (team.removedAt) throw new NothingToChange({ places: 0 });
    // While several teams is off, the guild's one team stays: rename it instead.
    if (!featureOn("multipleTeams") && (await tx.team.count({ where: { guildId: team.guildId, removedAt: null } })) <= 1) throw new LastTeam();
    const places = await tx.teamMember.findMany({ where: { teamId: id, endedAt: null }, select: { id: true, personId: true } });
    const chosenBy = await tx.guildFreelancerTeam.findMany({ where: { teamId: id, endedAt: null }, select: { freelancer: { select: { personId: true } } } });
    await lockPeople(tx, [...places.map((p) => p.personId), ...chosenBy.map((c) => c.freelancer.personId)]);
    const now = new Date();
    await tx.rosterCharacter.updateMany({ where: { teamId: id, endedAt: null }, data: { endedAt: now } });
    // Limited Freelancers who chose it lose it; they stay limited, even with no team left.
    const chosenRows = await tx.guildFreelancerTeam.findMany({ where: { teamId: id, endedAt: null }, select: { guildFreelancerId: true } });
    const limits = await tx.guildFreelancerTeam.updateMany({ where: { teamId: id, endedAt: null }, data: { endedAt: now, endedById: by, endReason: "TEAM_REMOVED" } });
    await tx.guildFreelancer.updateMany({ where: { id: { in: chosenRows.map((c) => c.guildFreelancerId) } }, data: { version: { increment: 1 } } });
    await tx.teamMember.updateMany({
      where: { teamId: id, endedAt: null },
      data: { endedAt: now, endedById: by, endReason: "TEAM_REMOVED", version: { increment: 1 } },
    });
    await tx.team.update({ where: { id }, data: { removedAt: now } });
    return {
      result: { places: places.length },
      entry: {
        action: "team.remove",
        guildId: team.guildId,
        teamId: id,
        subjectIds: [...new Set(places.map((p) => p.personId))],
        targetIds: [id],
        change: { places: places.length, freelancerLimits: limits.count },
      },
    };
  });
}

/** Someone restoreTeam brought back with another main, because theirs is the main on another team now. */
export interface RestoreSwitched {
  personId: string;
  displayName: string;
  /** The new main's first name, and the old one's. */
  mainName: string;
  oldMainName: string;
  /** Where the old main is the main now. */
  otherTeamName: string;
}

/**
 * With the person's lock held: the main for ended roster rows coming back.
 * The old main if it's live (rows hold only live characters) and free; else
 * the oldest free one of the rows; else their oldest free live character
 * (newCharacter, to add). With neither, there's no main to use.
 */
export async function pickRestoredMain<R extends { characterId: string; isMain: boolean }>(
  tx: Tx,
  guildId: string,
  personId: string,
  rows: R[],
): Promise<{ mainRow?: R; newCharacter?: Character; blocked: boolean; oldMain?: R; elsewhere: Map<string, string> }> {
  const elsewhere = new Map<string, string>();
  for (const r of rows) {
    const teamName = await mainElsewhere(tx, guildId, r.characterId);
    if (teamName !== undefined) elsewhere.set(r.characterId, teamName);
  }
  const oldMain = rows.find((r) => r.isMain);
  const blocked = oldMain !== undefined && elsewhere.has(oldMain.characterId);
  const mainRow = oldMain && !blocked ? oldMain : rows.find((r) => r !== oldMain && !elsewhere.has(r.characterId));
  const newCharacter = mainRow ? undefined : await oldestFreeCharacter(tx, guildId, personId, rows.map((r) => r.characterId));
  return { mainRow, newCharacter, blocked, oldMain, elsewhere };
}

export interface RestoreResult {
  restored: number;
  skipped: number;
  switched: RestoreSwitched[];
  /** People not brought back because every live character of theirs is the main elsewhere. */
  noFreeCharacter: { personId: string; displayName: string }[];
}

/**
 * Brings back a removed team and the places its removal ended, with their
 * roster rows. A place comes back only if the person is still approved and
 * has no other active place on the team; a roster row only if its
 * character is live. A Freelancer place never comes back (a Freelancer
 * belongs to the guild since feature 3). A main that's the main on another
 * of the guild's teams now comes back as an alt, and the person's oldest
 * free roster character, or else their oldest free live character, becomes
 * the main; with none, they aren't brought back. Refused if a live team now
 * has its name.
 */
export async function restoreTeam(directory: MemberDirectory, actor: Actor, teamId: string): Promise<RestoreResult> {
  const id = asUuid(teamId);
  await authorize(directory, actor, "team.remove", { teamId: id });
  const nothing: RestoreResult = { restored: 0, skipped: 0, switched: [], noFreeCharacter: [] };
  return audited(actor, async (tx) => {
    const team = await lockGuildThenTeam(tx, id);
    if (!team.removedAt) throw new NothingToChange(nothing);
    if (!featureOn("multipleTeams")) {
      if ((await tx.team.count({ where: { guildId: team.guildId, removedAt: null } })) > 0) throw new FeatureOff("multipleTeams");
    }
    if (!(await nameIsFree(tx, team.guildId, team.nameKey))) throw new TeamNameTaken();
    const removedAt = team.removedAt;
    const ended = await tx.teamMember.findMany({
      where: { teamId: id, endReason: "TEAM_REMOVED", endedAt: removedAt },
      orderBy: [{ addedAt: "asc" }, { id: "asc" }],
      include: { person: { select: { displayName: true } } },
    });
    // The Freelancer limits this removal ended (only those: same time, same reason).
    const chosen = await tx.guildFreelancerTeam.findMany({
      where: { teamId: id, endReason: "TEAM_REMOVED", endedAt: removedAt },
      select: { id: true, guildFreelancerId: true, freelancer: { select: { personId: true } } },
    });
    // Every person first, in sorted order, before anything about them is read.
    await lockPeople(tx, [...ended.map((p) => p.personId), ...chosen.map((c) => c.freelancer.personId)]);
    let freelancerLimits = 0;
    for (const c of chosen) {
      const f = await tx.guildFreelancer.findUnique({ where: { id: c.guildFreelancerId }, select: { endedAt: true, limited: true, limitSetAt: true } });
      // Only while that Freelancer place is still active and limited, and has no row for this team.
      if (!f || f.endedAt || !f.limited) continue;
      // Never over a newer pick: a limit set after the removal stays as the officer set it.
      if (f.limitSetAt && f.limitSetAt > removedAt) continue;
      if (await tx.guildFreelancerTeam.findFirst({ where: { guildFreelancerId: c.guildFreelancerId, teamId: id, endedAt: null } })) continue;
      await tx.guildFreelancerTeam.update({ where: { id: c.id }, data: { endedAt: null, endedById: null, endReason: null } });
      await tx.guildFreelancer.update({ where: { id: c.guildFreelancerId }, data: { version: { increment: 1 } } });
      freelancerLimits += 1;
    }
    const restoredPeople: string[] = [];
    const switched: RestoreSwitched[] = [];
    const noFreeCharacter: RestoreResult["noFreeCharacter"] = [];
    for (const place of ended) {
      if (place.type === "FREE_LANCER") continue;
      const member = await tx.guildMember.findUnique({
        where: { guildId_personId: { guildId: team.guildId, personId: place.personId } },
        include: { person: { select: { forgottenAt: true } } },
      });
      const active = await tx.teamMember.findFirst({ where: { teamId: id, personId: place.personId, endedAt: null } });
      if (member?.status !== "APPROVED" || member.person.forgottenAt || active) continue;
      const rows = await tx.rosterCharacter.findMany({
        where: { teamMemberId: place.id, endedAt: removedAt, character: { removedAt: null } },
        orderBy: [{ addedAt: "asc" }, { id: "asc" }],
        include: { character: true },
      });
      // A roster whose characters are all gone stays ended.
      if (rows.length === 0) continue;
      const { mainRow, newCharacter, blocked, oldMain, elsewhere } = await pickRestoredMain(tx, team.guildId, place.personId, rows);
      if (!mainRow && !newCharacter) {
        noFreeCharacter.push({ personId: place.personId, displayName: place.person.displayName });
        continue;
      }
      await tx.teamMember.update({ where: { id: place.id }, data: { endedAt: null, endedById: null, endReason: null, version: { increment: 1 } } });
      await clearBroughtInInTx(tx, team.guildId, place.personId, new Date());
      // Alts come back even while alts are switched off: what already exists
      // keeps working, and the switch only refuses making new ones.
      for (const r of rows) {
        await tx.rosterCharacter.update({ where: { id: r.id }, data: { endedAt: null, isMain: r === mainRow } });
      }
      if (newCharacter) {
        await tx.rosterCharacter.create({
          data: { teamMemberId: place.id, teamId: id, guildId: team.guildId, personId: place.personId, characterId: newCharacter.id, isMain: true },
        });
      }
      if (blocked) {
        const main = newCharacter ?? mainRow!.character;
        switched.push({
          personId: place.personId,
          displayName: place.person.displayName,
          mainName: main.firstName,
          oldMainName: oldMain!.character.firstName,
          otherTeamName: elsewhere.get(oldMain!.characterId)!,
        });
      }
      restoredPeople.push(place.personId);
    }
    await tx.team.update({ where: { id }, data: { removedAt: null } });
    const result: RestoreResult = { restored: restoredPeople.length, skipped: ended.length - restoredPeople.length, switched, noFreeCharacter };
    return {
      result,
      entry: {
        action: "team.restore",
        guildId: team.guildId,
        teamId: id,
        subjectIds: restoredPeople,
        targetIds: [id],
        change: { restored: result.restored, skipped: result.skipped, switched: switched.map((x) => x.personId), noFreeCharacter: noFreeCharacter.map((x) => x.personId), freelancerLimits },
      },
    };
  }).catch(nameRace);
}

export interface TeamSummary {
  id: string;
  name: string;
  /** freelancers: the guild's Freelancers not placed on this team (feature 3). */
  counts: { raiders: number; trials: number; freelancers: number };
}

/** The guild's active Freelancers, with the live teams a limited one chose. */
async function guildFreelancers(guildId: string): Promise<{ personId: string; teams: Set<string> | null }[]> {
  const rows = await prisma.guildFreelancer.findMany({
    where: { guildId, endedAt: null },
    select: { personId: true, limited: true, teams: { where: { endedAt: null }, select: { teamId: true } } },
  });
  return rows.map((r) => ({ personId: r.personId, teams: r.limited ? new Set(r.teams.map((t) => t.teamId)) : null }));
}

/** A guild Freelancer shows on a team when unlimited, or limited with that team chosen. */
const freelancesFor = (teamId: string) => ({ OR: [{ limited: false }, { teams: { some: { teamId, endedAt: null } } }] });

/** The guild's live teams with their counts. */
export async function listTeams(directory: MemberDirectory, actor: Actor, guildId: string): Promise<TeamSummary[]> {
  const id = asUuid(guildId);
  await authorize(directory, actor, "roster.view", { guildId: id });
  const teams = await prisma.team.findMany({ where: { guildId: id, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const places = await prisma.teamMember.findMany({
    where: { teamId: { in: teams.map((t) => t.id) }, endedAt: null },
    select: { teamId: true, type: true, personId: true },
  });
  const freelancers = await guildFreelancers(id);
  const count = (teamId: string, type: TeamMemberType) => places.filter((p) => p.teamId === teamId && p.type === type).length;
  return teams.map((t) => {
    const here = new Set(places.filter((p) => p.teamId === t.id).map((p) => p.personId));
    const listed = freelancers.filter((f) => !here.has(f.personId) && (f.teams === null || f.teams.has(t.id)));
    return {
      id: t.id,
      name: t.name,
      counts: { raiders: count(t.id, "RAIDER"), trials: count(t.id, "TRIAL"), freelancers: listed.length },
    };
  });
}

export interface RosterCharacterEntry {
  id: string;
  firstName: string;
  lastName: string;
  class: Character["class"];
  main: string | null;
  off: string | null;
  /** The main spec's role (E6.1's role counts). */
  mainRole: CharacterSpec["role"] | null;
  /** The off-spec's role, for its small badge. */
  offRole: CharacterSpec["role"] | null;
  isMain: boolean;
}

export interface RosterEntry {
  /** The place on this team; null for a guild Freelancer who isn't placed here. */
  teamMemberId: string | null;
  /** Their guild Freelancer place, when they have one (feature 3). */
  guildFreelancerId: string | null;
  /** The listed row's version (the place's, or the guild Freelancer place's), which Manage's buttons carry (feature 4). */
  version: number;
  personId: string;
  /** Their Discord display name: officers only (roster.manage); null for everyone else, who sees character names only. */
  displayName: string | null;
  type: TeamMemberType;
  /** A Guild Leader or Officer by the guild's mapped roles (their badge replaces Raider's; they count as their place does). */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  /** True for a guild Freelancer listed here without a place on this team. */
  freelancer: boolean;
  /** When this place (or the guild Freelancer place) started (E6.1: a Trial's week). */
  addedAt: Date;
  /** Officers only; null for everyone else. */
  reviewBy: Date | null;
  /** A Trial whose review date is the end of today or earlier, in the guild's timezone; false wherever reviewBy is hidden. */
  reviewDue: boolean;
  /** Their places on the guild's other live teams, with the main there. Only this guild's. */
  alsoOn: { type: TeamMemberType; teamName: string; mainName: string | null }[];
  /** A limited guild Freelancer's live chosen teams in this guild, A to Z; null when they may sign up for any team (and for places). */
  limitedTo: string[] | null;
  characters: RosterCharacterEntry[];
}

type WithSpecs = Character & { specs: CharacterSpec[] };
const spec = (specs: CharacterSpec[], slot: "MAIN" | "OFF") => specs.find((s) => s.slot === slot)?.spec ?? null;
const characterEntry = (c: WithSpecs, isMain: boolean): RosterCharacterEntry => ({
  id: c.id,
  firstName: c.firstName,
  lastName: c.lastName,
  class: c.class,
  main: spec(c.specs, "MAIN"),
  off: spec(c.specs, "OFF"),
  mainRole: c.specs.find((s) => s.slot === "MAIN")?.role ?? null,
  offRole: c.specs.find((s) => s.slot === "OFF")?.role ?? null,
  isMain,
});

/**
 * A team's active places, Raiders then Trials, each A to Z by roster main,
 * then the guild's Freelancers who aren't placed here, A to Z by their
 * oldest character, with their live characters claimed in this guild,
 * oldest first. Never Discord ids, join notes or officer notes.
 */
export async function getRoster(directory: MemberDirectory, actor: Actor, teamId: string): Promise<RosterEntry[]> {
  const id = asUuid(teamId);
  await authorize(directory, actor, "roster.view", { teamId: id });
  const team = await prisma.team.findUniqueOrThrow({ where: { id } });
  if (team.removedAt) throw new TeamRemoved();
  const officer = await checkAccess(directory, actor, "roster.manage", { teamId: id });
  const places = await prisma.teamMember.findMany({
    where: { teamId: id, endedAt: null },
    orderBy: [{ addedAt: "asc" }, { id: "asc" }],
    include: {
      person: { select: { displayName: true, discordId: true } },
      characters: { where: { endedAt: null }, include: { character: { include: { specs: true } } } },
    },
  });
  const here = new Set(places.map((p) => p.personId));
  const freelancers = await prisma.guildFreelancer.findMany({
    where: { guildId: team.guildId, endedAt: null, ...freelancesFor(id) },
    include: {
      teams: { where: { endedAt: null, team: { removedAt: null } }, select: { team: { select: { name: true, nameKey: true } } } },
      person: {
        select: {
          displayName: true,
          discordId: true,
          characters: {
            where: { removedAt: null, claims: { some: { guildId: team.guildId } } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            include: { specs: true },
          },
        },
      },
    },
  });
  const freelancerOf = new Map(freelancers.map((f) => [f.personId, f.id]));
  const people = [...new Set([...here, ...freelancers.map((f) => f.personId)])];
  const elsewhere = await prisma.teamMember.findMany({
    where: { personId: { in: people }, endedAt: null, teamId: { not: id }, team: { guildId: team.guildId, removedAt: null } },
    orderBy: [{ addedAt: "asc" }, { id: "asc" }],
    include: { team: { select: { name: true } }, characters: { where: { endedAt: null, isMain: true }, include: { character: true } } },
  });
  const alsoOn = (personId: string) =>
    elsewhere
      .filter((p) => p.personId === personId)
      .map((p) => {
        const main = p.characters[0]?.character;
        return { type: p.type, teamName: p.team.name, mainName: main ? `${main.firstName} ${main.lastName}` : null };
      });

  // Raiders, then Trials, each A to Z by roster main, so the bot and the site agree.
  const typeOrder: Record<TeamMemberType, number> = { RAIDER: 0, TRIAL: 1, FREE_LANCER: 2 };
  const mainName = (p: (typeof places)[number]) => {
    const main = p.characters.find((c) => c.isMain)?.character;
    return main ? `${main.firstName} ${main.lastName}` : p.person.displayName;
  };
  places.sort((a, b) => typeOrder[a.type] - typeOrder[b.type] || mainName(a).localeCompare(mainName(b), "en") || a.id.localeCompare(b.id));
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: team.guildId }, select: { timezone: true } });
  const endOfToday = DateTime.now().setZone(guild.timezone).endOf("day").toJSDate();
  const levelOf = await mappedLevels(directory, team.guildId);
  const placed: RosterEntry[] = places.map((p) => ({
    teamMemberId: p.id,
    guildFreelancerId: freelancerOf.get(p.personId) ?? null,
    version: p.version,
    personId: p.personId,
    displayName: officer ? p.person.displayName : null,
    type: p.type,
    lead: levelOf(p.person.discordId),
    freelancer: false,
    addedAt: p.addedAt,
    reviewBy: officer ? p.reviewBy : null,
    reviewDue: officer && p.type === "TRIAL" && p.reviewBy !== null && p.reviewBy <= endOfToday,
    alsoOn: alsoOn(p.personId),
    limitedTo: null,
    characters: p.characters
      .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.addedAt.getTime() - b.addedAt.getTime())
      .map((rc) => characterEntry(rc.character, rc.isMain)),
  }));
  const firstName = (f: (typeof freelancers)[number]) => {
    const c = f.person.characters[0];
    return c ? `${c.firstName} ${c.lastName}` : f.person.displayName;
  };
  const guildWide: RosterEntry[] = freelancers
    .filter((f) => !here.has(f.personId))
    .sort((a, b) => firstName(a).localeCompare(firstName(b), "en") || a.id.localeCompare(b.id))
    .map((f) => ({
      teamMemberId: null,
      guildFreelancerId: f.id,
      version: f.version,
      personId: f.personId,
      displayName: officer ? f.person.displayName : null,
      type: "FREE_LANCER",
      lead: levelOf(f.person.discordId),
      freelancer: true,
      addedAt: f.addedAt,
      reviewBy: null,
      reviewDue: false,
      alsoOn: alsoOn(f.personId),
      limitedTo: f.limited ? f.teams.map((t) => t.team).sort((a, b) => a.nameKey.localeCompare(b.nameKey, "en")).map((t) => t.name) : null,
      characters: f.person.characters.map((c) => characterEntry(c, false)),
    }));
  return [...placed, ...guildWide];
}

// ---------------------------------------------------------------- places

export function actorPersonId(actor: Actor): string {
  if (actor.kind === "person") return actor.person.id;
  if (actor.kind === "agent") return actor.officer.id;
  throw new Error("The system doesn't manage rosters.");
}

/** Checks the roster's characters against the person's live ones. */
async function checkRoster(tx: Tx, personId: string, characterIds: unknown, mainId: unknown): Promise<{ ids: string[]; mainId: string }> {
  if (!Array.isArray(characterIds) || characterIds.length === 0) throw new InvalidRoster("empty");
  const ids = characterIds.map(asUuid);
  if (new Set(ids).size !== ids.length) throw new InvalidRoster("duplicate");
  const main = asUuid(mainId);
  if (!ids.includes(main)) throw new InvalidRoster("main-missing");
  const found = await tx.character.findMany({ where: { id: { in: ids }, personId } });
  if (found.length !== ids.length) throw new InvalidRoster("not-theirs");
  if (found.some((c) => c.removedAt)) throw new InvalidRoster("removed");
  return { ids, mainId: main };
}

/** The live team where the character is the active roster main in this guild, other than the place given. */
async function mainElsewhere(tx: Tx, guildId: string, characterId: string, exceptPlace?: string): Promise<string | undefined> {
  const row = await tx.rosterCharacter.findFirst({
    where: { guildId, characterId, isMain: true, endedAt: null, ...(exceptPlace ? { teamMemberId: { not: exceptPlace } } : {}) },
    include: { team: { select: { name: true } } },
  });
  return row?.team.name;
}

/** With the person's lock held: refuses a main that's the main on another of the guild's teams. */
async function checkMainFree(tx: Tx, guildId: string, characterId: string, exceptPlace?: string): Promise<void> {
  const teamName = await mainElsewhere(tx, guildId, characterId, exceptPlace);
  if (teamName !== undefined) throw new MainElsewhere(characterId, teamName);
}

/** The one-main index lost a race: the same answer as the check, from that index's clash only. */
async function mainRace<T>(guildId: string, characterId: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (isMainClash(err)) {
      const row = await prisma.rosterCharacter.findFirst({ where: { guildId, characterId, isMain: true, endedAt: null }, include: { team: true } });
      throw new MainElsewhere(characterId, row?.team.name ?? "");
    }
    throw err;
  }
}

/** A P2002 from roster_main_per_guild, by that index's name, and nothing else. */
export function isMainClash(err: unknown): boolean {
  if (typeof err !== "object" || !err || (err as { code?: string }).code !== "P2002") return false;
  return JSON.stringify((err as { meta?: unknown }).meta ?? {}).includes("roster_main_per_guild") || String((err as Error).message).includes("roster_main_per_guild");
}

export interface PlaceInput {
  teamId: string;
  personId: string;
  type: TeamMemberType;
  characterIds: unknown;
  mainId: unknown;
  reviewBy?: Date;
}

/**
 * The shared inner step: team row, then the person's lock, then every check
 * again. Exported for joins.ts (E4's approve), which has authorized and
 * locked the guild and team rows first; an import-guard test keeps it there.
 */
/** by null means Ready Check placed them (auto-approve). */
export async function placeInTx(tx: Tx, by: string | null, input: PlaceInput, now: Date): Promise<TeamMember> {
  const team = await lockTeam(tx, input.teamId, "share");
  if (team.removedAt) throw new TeamRemoved();
  await lockPersonCharacters(tx, input.personId);
  const member = await tx.guildMember.findUnique({
    where: { guildId_personId: { guildId: team.guildId, personId: input.personId } },
    include: { person: { select: { forgottenAt: true } } },
  });
  if (member?.status !== "APPROVED" || member.person.forgottenAt) throw new NotApprovedMember();
  const active = await tx.teamMember.findFirst({ where: { teamId: team.id, personId: input.personId, endedAt: null } });
  if (active) throw new AlreadyOnTeam(active.id);
  const roster = await checkRoster(tx, input.personId, input.characterIds, input.mainId);
  const reviewBy = input.type === "TRIAL" ? checkReviewDate(input.reviewBy ?? defaultReview(now), now) : null;
  if (input.type !== "TRIAL" && input.reviewBy) throw new NotATrial();
  if (!TYPES.includes(input.type)) throw new InvalidPlaceType();
  await checkMainFree(tx, team.guildId, roster.mainId);
  const place = await tx.teamMember.create({
    data: { teamId: team.id, personId: input.personId, type: input.type, addedById: by, reviewBy },
  });
  await clearBroughtInInTx(tx, team.guildId, input.personId, now);
  await tx.rosterCharacter.createMany({
    data: roster.ids.map((characterId) => ({
      teamMemberId: place.id,
      teamId: team.id,
      guildId: team.guildId,
      personId: input.personId,
      characterId,
      isMain: characterId === roster.mainId,
    })),
  });
  return place;
}

/**
 * For ghosts.ts only, after ghosts.manage is authorized and ghosts are
 * allowed: places a ghost through the same checks as anyone. Refuses
 * anyone who isn't a ghost, so it can't place a real person.
 */
export async function placeGhostInTx(
  tx: Tx,
  by: string,
  input: PlaceInput,
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<TeamMember> {
  if (!ghostsAllowed(env, lockPath)) throw new GhostsNotAllowed();
  const person = await tx.person.findUnique({ where: { id: input.personId }, select: { isTest: true } });
  if (!person?.isTest) throw new Error("Only ghosts are placed this way.");
  return placeInTx(tx, by, input, new Date());
}

/** With the person's lock held: their oldest live character that isn't the main on another of the guild's teams. */
export async function oldestFreeCharacter(tx: Tx, guildId: string, personId: string, except: string[] = []): Promise<Character | undefined> {
  const live = await tx.character.findMany({ where: { personId, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  for (const c of live) {
    if (except.includes(c.id)) continue;
    if ((await mainElsewhere(tx, guildId, c.id)) === undefined) return c;
  }
  return undefined;
}

/** The guild row FOR SHARE: every step that may touch a guild place takes it before the teams and the person (feature 4). */
export async function lockGuildShare(tx: Tx, guildId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${guildId}::uuid FOR SHARE`;
}

/**
 * Places an approved member on a team as a Raider or Trial. The main is
 * mainId, or with none their oldest free live character; characterIds are
 * the roster (the main alone by default), and alts may be mains elsewhere.
 * A guild Freelancer keeps their guild place unless alsoFreelances is false,
 * which ends it (NOW_ON_TEAM, named in the audit entry as
 * endedFreelancerId, so undoAdd can bring it back). Locks: guild row, team,
 * person. The person is told (a PersonNotice).
 */
export async function addToTeam(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: string; personId: string; type: unknown; characterIds?: unknown; mainId?: unknown; reviewBy?: Date; alsoFreelances?: boolean },
): Promise<TeamMember> {
  const teamId = asUuid(input.teamId);
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "roster.manage", { teamId, personId });
  const type = cleanType(input.type);
  const by = actorPersonId(actor);
  const first = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
  // While alts are switched off, a roster holds the main alone.
  if (!featureOn("alts") && Array.isArray(input.characterIds) && input.characterIds.length > 1) throw new FeatureOff("alts");
  let chosenMain: string | undefined = input.mainId === undefined ? undefined : asUuid(input.mainId);
  return withAudit(
    actor,
    (r: { place: TeamMember; guildId: string; roster: string[]; mainId: string; endedFreelancerId?: string }) => ({
      action: "roster.add",
      guildId: r.guildId,
      teamId,
      subjectIds: [personId],
      targetIds: [r.place.id, ...(r.endedFreelancerId ? [r.endedFreelancerId] : [])],
      change: {
        type,
        characterIds: r.roster,
        mainId: r.mainId,
        reviewBy: r.place.reviewBy?.toISOString() ?? null,
        ...(r.endedFreelancerId ? { endedFreelancerId: r.endedFreelancerId } : {}),
      },
      notify: [{ personId }],
    }),
    async (tx) => {
      await lockGuildShare(tx, first.guildId);
      await lockTeam(tx, teamId, "share");
      await lockPersonCharacters(tx, personId);
      if (chosenMain === undefined) {
        const free = await oldestFreeCharacter(tx, first.guildId, personId);
        if (!free) throw new MainElsewhere("", (await anyMainTeam(tx, first.guildId, personId)) ?? "");
        chosenMain = free.id;
      }
      const characterIds = input.characterIds === undefined ? [chosenMain] : input.characterIds;
      const place = await placeInTx(tx, by, { teamId, personId, type, characterIds, mainId: chosenMain, reviewBy: input.reviewBy }, new Date());
      let endedFreelancerId: string | undefined;
      if (input.alsoFreelances === false) {
        const row = await tx.guildFreelancer.findFirst({ where: { guildId: first.guildId, personId, endedAt: null } });
        if (row) {
          const now = new Date();
          await tx.guildFreelancer.update({ where: { id: row.id }, data: { endedAt: now, endedById: by, endReason: "NOW_ON_TEAM", version: { increment: 1 } } });
          await tx.guildFreelancerTeam.updateMany({ where: { guildFreelancerId: row.id, endedAt: null }, data: { endedAt: now, endedById: by, endReason: "FREELANCER_ENDED" } });
          endedFreelancerId = row.id;
        }
      }
      const rows = await tx.rosterCharacter.findMany({ where: { teamMemberId: place.id } });
      return { place, guildId: first.guildId, roster: rows.map((r) => r.characterId).sort(), mainId: rows.find((r) => r.isMain)!.characterId, endedFreelancerId };
    },
  )
    .catch(async (err) => {
      if (!isMainClash(err) || chosenMain === undefined) throw err;
      return mainRace(first.guildId, chosenMain, () => Promise.reject(err));
    })
    .then((r) => r.place);
}

/** Where one of the person's characters is the main in this guild, for a refusal's words. */
async function anyMainTeam(tx: Tx, guildId: string, personId: string): Promise<string | undefined> {
  const row = await tx.rosterCharacter.findFirst({ where: { guildId, personId, isMain: true, endedAt: null }, include: { team: { select: { name: true } } } });
  return row?.team.name;
}

/** The place, its team (locked FOR SHARE) and the person's lock, in that order, refusing ended places and removed teams. */
async function lockPlace(tx: Tx, teamMemberId: string): Promise<{ place: TeamMember; team: Team }> {
  const first = await tx.teamMember.findUniqueOrThrow({ where: { id: teamMemberId }, include: { team: { select: { guildId: true } } } });
  // Guild row first, then the team, then the person (feature 4's lock order).
  await lockGuildShare(tx, first.team.guildId);
  const team = await lockTeam(tx, first.teamId, "share");
  await lockPersonCharacters(tx, first.personId);
  const place = await tx.teamMember.findUniqueOrThrow({ where: { id: teamMemberId } });
  if (team.removedAt) throw new TeamRemoved();
  if (place.endedAt) throw new PlaceEnded();
  return { place, team };
}

/** Moves a place between Raider and Trial, in place, so sign-ups keep pointing at it. Freelancer belongs to the guild. */
export async function changeType(
  directory: MemberDirectory,
  actor: Actor,
  teamMemberId: string,
  rawType: unknown,
  options: { reviewBy?: Date; version?: number } = {},
): Promise<TeamMember> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  const type = cleanType(rawType);
  return audited(actor, async (tx) => {
    const { place, team } = await lockPlace(tx, id);
    if (options.version !== undefined && place.version !== options.version) throw new StalePlace();
    if (place.type === type) throw new NothingToChange(place);
    if (type !== "TRIAL" && options.reviewBy) throw new NotATrial();
    const now = new Date();
    const reviewBy = type === "TRIAL" ? checkReviewDate(options.reviewBy ?? defaultReview(now), now) : null;
    const result = await tx.teamMember.update({ where: { id }, data: { type, reviewBy, version: { increment: 1 } } });
    return {
      result,
      entry: {
        action: "roster.type",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [place.personId],
        targetIds: [id],
        // reviewByBefore lets the Undo put the old review date back (feature 4, slice 2).
        change: { before: place.type, after: type, reviewBy: reviewBy?.toISOString() ?? null, reviewByBefore: place.reviewBy?.toISOString() ?? null, type },
        notify: [{ personId: place.personId }],
      },
    };
  });
}

/** Sets or clears a Trial's review date. */
export async function setReviewBy(directory: MemberDirectory, actor: Actor, teamMemberId: string, date: Date | null): Promise<TeamMember> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  return audited(actor, async (tx) => {
    const { place, team } = await lockPlace(tx, id);
    if (place.type !== "TRIAL") throw new NotATrial();
    const reviewBy = date === null ? null : checkReviewDate(date, new Date());
    if ((place.reviewBy?.getTime() ?? null) === (reviewBy?.getTime() ?? null)) throw new NothingToChange(place);
    const result = await tx.teamMember.update({ where: { id }, data: { reviewBy, version: { increment: 1 } } });
    return {
      result,
      entry: {
        action: "roster.reviewBy",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [place.personId],
        targetIds: [id],
        change: { before: place.reviewBy?.toISOString() ?? null, after: reviewBy?.toISOString() ?? null },
      },
    };
  });
}

/** Chooses which of the person's characters are on the roster, and the main. */
export async function setRosterCharacters(
  directory: MemberDirectory,
  actor: Actor,
  teamMemberId: string,
  input: { characterIds: unknown; mainId: unknown },
): Promise<TeamMember> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  if (!featureOn("alts") && Array.isArray(input.characterIds) && input.characterIds.length > 1) throw new FeatureOff("alts");
  return audited(actor, async (tx) => {
    const { place, team } = await lockPlace(tx, id);
    const roster = await checkRoster(tx, place.personId, input.characterIds, input.mainId);
    const current = await tx.rosterCharacter.findMany({ where: { teamMemberId: id, endedAt: null } });
    const before = { characterIds: current.map((r) => r.characterId).sort(), mainId: current.find((r) => r.isMain)?.characterId ?? null };
    const after = { characterIds: [...roster.ids].sort(), mainId: roster.mainId };
    if (JSON.stringify(before) === JSON.stringify(after)) throw new NothingToChange(place);
    await checkMainFree(tx, team.guildId, roster.mainId, id);
    const now = new Date();
    // End what goes, and the old main row if the main moves; then add what's new.
    const keep = new Set(roster.ids);
    for (const row of current) {
      if (!keep.has(row.characterId) || row.isMain !== (row.characterId === roster.mainId)) {
        await tx.rosterCharacter.update({ where: { id: row.id }, data: { endedAt: now } });
      }
    }
    const still = new Set(
      current.filter((r) => keep.has(r.characterId) && r.isMain === (r.characterId === roster.mainId)).map((r) => r.characterId),
    );
    // The new main first, so the one-main index never sees two.
    const add = roster.ids.filter((c) => !still.has(c)).sort((a, b) => Number(b === roster.mainId) - Number(a === roster.mainId));
    for (const characterId of add) {
      await tx.rosterCharacter.create({
        data: { teamMemberId: id, teamId: team.id, guildId: team.guildId, personId: place.personId, characterId, isMain: characterId === roster.mainId },
      });
    }
    const result = await tx.teamMember.update({ where: { id }, data: { version: { increment: 1 } } });
    return {
      result,
      entry: { action: "roster.characters", guildId: team.guildId, teamId: team.id, subjectIds: [place.personId], targetIds: [id], change: { before, after } },
    };
  }).catch(async (err) => {
    if (!isMainClash(err)) throw err;
    const row = await prisma.teamMember.findUniqueOrThrow({ where: { id }, include: { team: true } });
    return mainRace(row.team.guildId, asUuid(input.mainId), () => Promise.reject(err));
  });
}

/** Ends a place on a team, keeping it as history. Ending an ended place does nothing. */
export async function endPlace(directory: MemberDirectory, actor: Actor, teamMemberId: string, options: { reason?: unknown; version?: number } = {}): Promise<void> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  const reason = cleanReason(options.reason);
  const by = actorPersonId(actor);
  await audited(actor, async (tx) => {
    let locked: { place: TeamMember; team: Team };
    try {
      locked = await lockPlace(tx, id);
    } catch (err) {
      if (err instanceof PlaceEnded) throw new NothingToChange(undefined);
      throw err;
    }
    const { place, team } = locked;
    if (options.version !== undefined && place.version !== options.version) throw new StalePlace();
    const now = new Date();
    await tx.rosterCharacter.updateMany({ where: { teamMemberId: id, endedAt: null }, data: { endedAt: now } });
    await tx.teamMember.update({ where: { id }, data: { endedAt: now, endedById: by, endReason: "REMOVED_FROM_TEAM", version: { increment: 1 } } });
    return {
      result: undefined,
      entry: {
        action: "roster.end",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [place.personId],
        targetIds: [id],
        texts: reason ? [{ kind: "reason", text: reason }] : undefined,
        notify: [{ personId: place.personId }],
      },
    };
  });
}

// ---------------------------------------------------------------- removing from the guild

/**
 * Removes someone from the guild: their membership becomes LEFT, every
 * active place on the guild's teams ends with its roster rows, and their
 * names are released there. Refused for themselves, someone with no
 * pending or approved membership, the server's owner, anyone holding a
 * mapped role (their power comes from Discord, so remove the role first),
 * and anyone of the remover's standing or higher. Discord roles are never
 * touched. The site rechecks their sessions after (E6's route).
 */
export async function removeFromGuild(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; personId: string; reason?: unknown; version?: number; fingerprint?: string },
): Promise<void> {
  const guildId = asUuid(input.guildId);
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "member.remove", { guildId, personId });
  const reason = cleanReason(input.reason);
  const by = actorPersonId(actor);
  const refusal = await removalBlock(directory, actor, guildId, personId);
  if (refusal) throw new CannotRemove(refusal);
  const teamIds = (await prisma.teamMember.findMany({ where: { personId, endedAt: null, team: { guildId } }, select: { teamId: true } })).map((t) => t.teamId);

  await withAudit(
    actor,
    (places: number) => ({
      action: "member.remove",
      guildId,
      subjectIds: [personId],
      targetIds: [personId],
      change: { places },
      texts: reason ? [{ kind: "reason", text: reason }] : undefined,
      notify: [{ personId }],
    }),
    async (tx) => {
      // Guild row, then the teams in sorted order, then the person, then the rows (feature 4's lock order).
      await lockGuildShare(tx, guildId);
      for (const t of [...new Set(teamIds)].sort()) await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${t}::uuid FOR SHARE`;
      await lockPersonCharacters(tx, personId);
      const member = await tx.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } } });
      if (member?.status !== "APPROVED" && member?.status !== "PENDING") throw new CannotRemove("not-member");
      if (input.version !== undefined && member.version !== input.version) throw new StalePlace();
      const now = new Date();
      const where = { personId, endedAt: null, team: { guildId } };
      const places = await tx.teamMember.findMany({ where, select: { id: true, teamId: true } });
      // A place on a team not locked above (added since the read) means the list changed: stop, as a stale press would.
      if (places.some((p) => !teamIds.includes(p.teamId))) throw new RemovalChanged();
      if (input.fingerprint !== undefined && (await removalFingerprint(tx, guildId, personId, member.version)) !== input.fingerprint) throw new RemovalChanged();
      await tx.rosterCharacter.updateMany({ where: { teamMemberId: { in: places.map((p) => p.id) }, endedAt: null }, data: { endedAt: now } });
      await tx.teamMember.updateMany({ where: { id: { in: places.map((p) => p.id) } }, data: { endedAt: now, endedById: by, endReason: "REMOVED_FROM_GUILD", version: { increment: 1 } } });
      // Their guild Freelancer place ends too (feature 3).
      await tx.guildFreelancerTeam.updateMany({
        where: { guildId, freelancer: { personId, endedAt: null }, endedAt: null },
        data: { endedAt: now, endedById: by, endReason: "FREELANCER_ENDED" },
      });
      await tx.guildFreelancer.updateMany({ where: { guildId, personId, endedAt: null }, data: { endedAt: now, endedById: by, endReason: "REMOVED_FROM_GUILD", version: { increment: 1 } } });
      await tx.guildMember.update({ where: { id: member.id }, data: { status: "LEFT", leftAt: now, removedById: by, version: { increment: 1 } } });
      await releaseNamesInGuild(tx, personId, guildId);
      await endComingSignUpsInTx(tx, { guildId, personId }, now);
      return places.length;
    },
  );
}

/** What Remove from the guild would end changed since it was shown: nothing was done; show the new list. */
export class RemovalChanged extends Error {
  constructor() {
    super("What this would end changed since. Here it is now.");
    this.name = "RemovalChanged";
  }
}

/** Why removeFromGuild would refuse, checked the same way, or undefined (the doors use it to leave the action out). */
export async function removalBlock(directory: MemberDirectory, actor: Actor, guildId: string, personId: string): Promise<RemoveRefusal | undefined> {
  if (actorPersonId(actor) === personId) return "self";
  // Membership comes from the guild's own records, so someone who left Discord can still be removed.
  const row = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } } });
  if (row?.status !== "APPROVED" && row?.status !== "PENDING") return "not-member";
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId }, include: { roles: true } });
  const target = await prisma.person.findUniqueOrThrow({ where: { id: personId } });
  if (directory.ownerId(guild.serverId) === target.discordId) return "owner";
  const held = new Set(directory.roles(guild.serverId, target.discordId));
  if (guild.roles.some((r) => held.has(r.roleId))) return "holds-role";
  const mine = await guildStanding(directory, actor, guildId);
  const theirs = await guildStanding(directory, { kind: "person", person: target }, guildId);
  if (STANDINGS.indexOf(theirs.standing) >= STANDINGS.indexOf(mine.standing)) return "standing";
  return undefined;
}

async function removalFingerprint(tx: Tx | typeof prisma, guildId: string, personId: string, version: number): Promise<string> {
  const places = await tx.teamMember.findMany({ where: { personId, endedAt: null, team: { guildId } }, select: { id: true, version: true } });
  const freelancer = await tx.guildFreelancer.findFirst({ where: { guildId, personId, endedAt: null }, select: { id: true, version: true } });
  const parts = [`m${version}`, ...places.map((p) => `${p.id}.${p.version}`).sort(), freelancer ? `f${freelancer.id}.${freelancer.version}` : "f-"];
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);
}

export type RemovalPreview =
  | { ok: true; teams: string[]; freelancer: boolean; pending: boolean; version: number; fingerprint: string }
  | { ok: false; refusal: RemoveRefusal };

/**
 * What Remove from the guild would end, for its confirmation: the teams
 * (A to Z) and whether they're a guild Freelancer, with the membership's
 * version and a fingerprint of the list, which Confirm sends back; or why
 * it would be refused (member.remove).
 */
export async function removalPreview(directory: MemberDirectory, actor: Actor, input: { guildId: string; personId: string }): Promise<RemovalPreview> {
  const guildId = asUuid(input.guildId);
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "member.remove", { guildId, personId });
  const refusal = await removalBlock(directory, actor, guildId, personId);
  if (refusal) return { ok: false, refusal };
  const member = await prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId, personId } } });
  const places = await prisma.teamMember.findMany({ where: { personId, endedAt: null, team: { guildId } }, select: { team: { select: { name: true } } } });
  const freelancer = await prisma.guildFreelancer.findFirst({ where: { guildId, personId, endedAt: null }, select: { id: true } });
  return {
    ok: true,
    teams: places.map((p) => p.team.name).sort((a, b) => a.localeCompare(b)),
    freelancer: freelancer !== null,
    pending: member.status === "PENDING",
    version: member.version,
    fingerprint: await removalFingerprint(prisma, guildId, personId, member.version),
  };
}
