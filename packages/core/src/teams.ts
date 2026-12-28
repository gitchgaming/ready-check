import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { authorize, checkAccess, guildStanding, STANDINGS, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit, type AuditEntry, type Tx } from "./audit.js";
import { cleanGuildName, cleanParagraph, guildNameKey } from "./guilds.js";
import { lockPersonCharacters, releaseNamesInGuild } from "./characters.js";
import { GHOST_LOCK_PATH, GhostsNotAllowed, ghostsAllowed, type Env } from "./ghosts.js";
import type { Character, CharacterSpec, Team, TeamMember, TeamMemberType } from "./generated/prisma/client.js";

// E2 of phase 1: teams, places on them and their rosters. Officers create,
// rename, remove and restore teams; place approved members as Raider, Trial
// or Freelancer; choose their roster characters with one main; and remove
// people from the guild. Locks always go team row first (FOR SHARE to add
// or change a place, FOR UPDATE to remove or restore a team), then people
// (E1's per-person lock, in sorted order when there are several), so nobody
// lands on a team while it's being removed. The contract is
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

export class InvalidPlaceType extends Error {
  constructor() {
    super("A place is Raider, Trial or Freelancer.");
    this.name = "InvalidPlaceType";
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
const TYPES: readonly TeamMemberType[] = ["RAIDER", "TRIAL", "FREE_LANCER"];

/** Thrown inside a transaction when nothing would change, so it rolls back: no audit row, no announcement. */
class NothingToChange<T> extends Error {
  constructor(readonly value: T) {
    super("Nothing to change.");
  }
}

/** Runs an audited change that may turn out to be a no-op. */
async function audited<T>(actor: Actor, change: (tx: Tx) => Promise<{ result: T; entry: AuditEntry }>): Promise<T> {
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
async function lockTeam(tx: Tx, teamId: string, mode: "share" | "update"): Promise<Team> {
  const rows =
    mode === "share"
      ? await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Team" WHERE "id" = ${teamId}::uuid FOR SHARE`
      : await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Team" WHERE "id" = ${teamId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new TeamRemoved();
  return tx.team.findUniqueOrThrow({ where: { id: teamId } });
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
    const team = await lockTeam(tx, id, "update");
    if (team.removedAt) throw new NothingToChange({ places: 0 });
    const places = await tx.teamMember.findMany({ where: { teamId: id, endedAt: null }, select: { id: true, personId: true } });
    await lockPeople(tx, places.map((p) => p.personId));
    const now = new Date();
    await tx.rosterCharacter.updateMany({ where: { teamId: id, endedAt: null }, data: { endedAt: now } });
    await tx.teamMember.updateMany({
      where: { teamId: id, endedAt: null },
      data: { endedAt: now, endedById: by, endReason: "TEAM_REMOVED" },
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
        change: { places: places.length },
      },
    };
  });
}

/**
 * Brings back a removed team and the places its removal ended, with their
 * roster rows. A place comes back only if the person is still approved and
 * has no other active place on the team; a roster row only if its
 * character is live. Refused if a live team now has its name.
 */
export async function restoreTeam(
  directory: MemberDirectory,
  actor: Actor,
  teamId: string,
): Promise<{ restored: number; skipped: number }> {
  const id = asUuid(teamId);
  await authorize(directory, actor, "team.remove", { teamId: id });
  return audited(actor, async (tx) => {
    const team = await lockTeam(tx, id, "update");
    if (!team.removedAt) throw new NothingToChange({ restored: 0, skipped: 0 });
    if (!(await nameIsFree(tx, team.guildId, team.nameKey))) throw new TeamNameTaken();
    const removedAt = team.removedAt;
    const ended = await tx.teamMember.findMany({
      where: { teamId: id, endReason: "TEAM_REMOVED", endedAt: removedAt },
      select: { id: true, personId: true },
    });
    await lockPeople(tx, ended.map((p) => p.personId));
    const restoredPeople: string[] = [];
    for (const place of ended) {
      const member = await tx.guildMember.findUnique({
        where: { guildId_personId: { guildId: team.guildId, personId: place.personId } },
        include: { person: { select: { forgottenAt: true } } },
      });
      const active = await tx.teamMember.findFirst({ where: { teamId: id, personId: place.personId, endedAt: null } });
      if (member?.status !== "APPROVED" || member.person.forgottenAt || active) continue;
      await tx.teamMember.update({ where: { id: place.id }, data: { endedAt: null, endedById: null, endReason: null } });
      await tx.rosterCharacter.updateMany({
        where: { teamMemberId: place.id, endedAt: removedAt, character: { removedAt: null } },
        data: { endedAt: null },
      });
      // A roster that came back without its main (the main was removed since) gets its oldest live alt as main.
      await ensureMain(tx, place.id);
      restoredPeople.push(place.personId);
    }
    // Every active place keeps at least one roster character; one whose characters are all gone ends again.
    for (const place of ended) {
      const count = await tx.rosterCharacter.count({ where: { teamMemberId: place.id, endedAt: null } });
      const row = await tx.teamMember.findUniqueOrThrow({ where: { id: place.id } });
      if (row.endedAt === null && count === 0) {
        await tx.teamMember.update({ where: { id: place.id }, data: { endedAt: removedAt, endReason: "TEAM_REMOVED" } });
        restoredPeople.splice(restoredPeople.indexOf(place.personId), 1);
      }
    }
    await tx.team.update({ where: { id }, data: { removedAt: null } });
    const result = { restored: restoredPeople.length, skipped: ended.length - restoredPeople.length };
    return {
      result,
      entry: { action: "team.restore", guildId: team.guildId, teamId: id, subjectIds: restoredPeople, targetIds: [id], change: result },
    };
  }).catch(nameRace);
}

async function ensureMain(tx: Tx, teamMemberId: string): Promise<void> {
  const rows = await tx.rosterCharacter.findMany({ where: { teamMemberId, endedAt: null }, orderBy: [{ addedAt: "asc" }, { id: "asc" }] });
  if (rows.length === 0 || rows.some((r) => r.isMain)) return;
  await tx.rosterCharacter.update({ where: { id: rows[0]!.id }, data: { isMain: true } });
}

export interface TeamSummary {
  id: string;
  name: string;
  counts: { raiders: number; trials: number; freelancers: number };
}

/** The guild's live teams with their counts. */
export async function listTeams(directory: MemberDirectory, actor: Actor, guildId: string): Promise<TeamSummary[]> {
  const id = asUuid(guildId);
  await authorize(directory, actor, "roster.view", { guildId: id });
  const teams = await prisma.team.findMany({ where: { guildId: id, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const counts = await prisma.teamMember.groupBy({
    by: ["teamId", "type"],
    where: { teamId: { in: teams.map((t) => t.id) }, endedAt: null },
    _count: { _all: true },
  });
  const count = (teamId: string, type: TeamMemberType) => counts.find((c) => c.teamId === teamId && c.type === type)?._count._all ?? 0;
  return teams.map((t) => ({
    id: t.id,
    name: t.name,
    counts: { raiders: count(t.id, "RAIDER"), trials: count(t.id, "TRIAL"), freelancers: count(t.id, "FREE_LANCER") },
  }));
}

export interface RosterEntry {
  teamMemberId: string;
  personId: string;
  displayName: string;
  type: TeamMemberType;
  /** When this place started (E6.1: a Trial's week). */
  addedAt: Date;
  /** Officers only; null for everyone else. */
  reviewBy: Date | null;
  /** A Trial whose review date is the end of today or earlier, in the guild's timezone; false wherever reviewBy is hidden. */
  reviewDue: boolean;
  characters: {
    id: string;
    firstName: string;
    lastName: string;
    class: Character["class"];
    main: string | null;
    off: string | null;
    /** The main spec's role (E6.1's role counts). */
    mainRole: CharacterSpec["role"] | null;
    isMain: boolean;
  }[];
}

/** A team's active places, roster main first. Never Discord ids, join notes or officer notes. */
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
      person: { select: { displayName: true } },
      characters: { where: { endedAt: null }, include: { character: { include: { specs: true } } } },
    },
  });
  const spec = (specs: CharacterSpec[], slot: "MAIN" | "OFF") => specs.find((s) => s.slot === slot)?.spec ?? null;
  // Raiders, then Trials, then Freelancers, each A to Z by roster main, so the bot and the site agree.
  const typeOrder: Record<TeamMemberType, number> = { RAIDER: 0, TRIAL: 1, FREE_LANCER: 2 };
  const mainName = (p: (typeof places)[number]) => {
    const main = p.characters.find((c) => c.isMain)?.character;
    return main ? `${main.firstName} ${main.lastName}` : p.person.displayName;
  };
  places.sort((a, b) => typeOrder[a.type] - typeOrder[b.type] || mainName(a).localeCompare(mainName(b), "en") || a.id.localeCompare(b.id));
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: team.guildId }, select: { timezone: true } });
  const endOfToday = DateTime.now().setZone(guild.timezone).endOf("day").toJSDate();
  return places.map((p) => ({
    teamMemberId: p.id,
    personId: p.personId,
    displayName: p.person.displayName,
    type: p.type,
    addedAt: p.addedAt,
    reviewBy: officer ? p.reviewBy : null,
    reviewDue: officer && p.type === "TRIAL" && p.reviewBy !== null && p.reviewBy <= endOfToday,
    characters: p.characters
      .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.addedAt.getTime() - b.addedAt.getTime())
      .map((rc) => ({
        id: rc.character.id,
        firstName: rc.character.firstName,
        lastName: rc.character.lastName,
        class: rc.character.class,
        main: spec(rc.character.specs, "MAIN"),
        off: spec(rc.character.specs, "OFF"),
        mainRole: rc.character.specs.find((s) => s.slot === "MAIN")?.role ?? null,
        isMain: rc.isMain,
      })),
  }));
}

// ---------------------------------------------------------------- places

function actorPersonId(actor: Actor): string {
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
export async function placeInTx(tx: Tx, by: string, input: PlaceInput, now: Date): Promise<TeamMember> {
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
  const place = await tx.teamMember.create({
    data: { teamId: team.id, personId: input.personId, type: input.type, addedById: by, reviewBy },
  });
  await tx.rosterCharacter.createMany({
    data: roster.ids.map((characterId) => ({
      teamMemberId: place.id,
      teamId: team.id,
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

export async function addToTeam(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: string; personId: string; type: unknown; characterIds: unknown; mainId: unknown; reviewBy?: Date },
): Promise<TeamMember> {
  const teamId = asUuid(input.teamId);
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "roster.manage", { teamId, personId });
  const type = cleanType(input.type);
  const by = actorPersonId(actor);
  return withAudit(
    actor,
    (r: { place: TeamMember; guildId: string; roster: string[]; mainId: string }) => ({
      action: "roster.add",
      guildId: r.guildId,
      teamId,
      subjectIds: [personId],
      targetIds: [r.place.id],
      change: { type, characterIds: r.roster, mainId: r.mainId, reviewBy: r.place.reviewBy?.toISOString() ?? null },
    }),
    async (tx) => {
      const place = await placeInTx(tx, by, { teamId, personId, type, characterIds: input.characterIds, mainId: input.mainId, reviewBy: input.reviewBy }, new Date());
      const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
      const rows = await tx.rosterCharacter.findMany({ where: { teamMemberId: place.id } });
      return { place, guildId: team.guildId, roster: rows.map((r) => r.characterId).sort(), mainId: rows.find((r) => r.isMain)!.characterId };
    },
  ).then((r) => r.place);
}

/** The place, its team (locked FOR SHARE) and the person's lock, in that order, refusing ended places and removed teams. */
async function lockPlace(tx: Tx, teamMemberId: string): Promise<{ place: TeamMember; team: Team }> {
  const first = await tx.teamMember.findUniqueOrThrow({ where: { id: teamMemberId } });
  const team = await lockTeam(tx, first.teamId, "share");
  await lockPersonCharacters(tx, first.personId);
  const place = await tx.teamMember.findUniqueOrThrow({ where: { id: teamMemberId } });
  if (team.removedAt) throw new TeamRemoved();
  if (place.endedAt) throw new PlaceEnded();
  return { place, team };
}

/** Moves a place between Raider, Trial and Freelancer, in place, so sign-ups keep pointing at it. */
export async function changeType(
  directory: MemberDirectory,
  actor: Actor,
  teamMemberId: string,
  rawType: unknown,
  options: { reviewBy?: Date } = {},
): Promise<TeamMember> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  const type = cleanType(rawType);
  return audited(actor, async (tx) => {
    const { place, team } = await lockPlace(tx, id);
    if (place.type === type) throw new NothingToChange(place);
    if (type !== "TRIAL" && options.reviewBy) throw new NotATrial();
    const now = new Date();
    const reviewBy = type === "TRIAL" ? checkReviewDate(options.reviewBy ?? defaultReview(now), now) : null;
    const result = await tx.teamMember.update({ where: { id }, data: { type, reviewBy } });
    return {
      result,
      entry: {
        action: "roster.type",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [place.personId],
        targetIds: [id],
        change: { before: place.type, after: type, reviewBy: reviewBy?.toISOString() ?? null },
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
    const result = await tx.teamMember.update({ where: { id }, data: { reviewBy } });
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
  return audited(actor, async (tx) => {
    const { place, team } = await lockPlace(tx, id);
    const roster = await checkRoster(tx, place.personId, input.characterIds, input.mainId);
    const current = await tx.rosterCharacter.findMany({ where: { teamMemberId: id, endedAt: null } });
    const before = { characterIds: current.map((r) => r.characterId).sort(), mainId: current.find((r) => r.isMain)?.characterId ?? null };
    const after = { characterIds: [...roster.ids].sort(), mainId: roster.mainId };
    if (JSON.stringify(before) === JSON.stringify(after)) throw new NothingToChange(place);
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
        data: { teamMemberId: id, teamId: team.id, personId: place.personId, characterId, isMain: characterId === roster.mainId },
      });
    }
    return {
      result: place,
      entry: { action: "roster.characters", guildId: team.guildId, teamId: team.id, subjectIds: [place.personId], targetIds: [id], change: { before, after } },
    };
  });
}

/** Ends a place on a team, keeping it as history. Ending an ended place does nothing. */
export async function endPlace(directory: MemberDirectory, actor: Actor, teamMemberId: string, options: { reason?: unknown } = {}): Promise<void> {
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
    const now = new Date();
    await tx.rosterCharacter.updateMany({ where: { teamMemberId: id, endedAt: null }, data: { endedAt: now } });
    await tx.teamMember.update({ where: { id }, data: { endedAt: now, endedById: by, endReason: "REMOVED_FROM_TEAM" } });
    return {
      result: undefined,
      entry: {
        action: "roster.end",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [place.personId],
        targetIds: [id],
        texts: reason ? [{ kind: "reason", text: reason }] : undefined,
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
  input: { guildId: string; personId: string; reason?: unknown },
): Promise<void> {
  const guildId = asUuid(input.guildId);
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "member.remove", { guildId, personId });
  const reason = cleanReason(input.reason);
  const by = actorPersonId(actor);
  if (by === personId) throw new CannotRemove("self");
  // Membership comes from the guild's own records, so someone who left Discord can still be removed.
  const row = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } } });
  if (row?.status !== "APPROVED" && row?.status !== "PENDING") throw new CannotRemove("not-member");

  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId }, include: { roles: true } });
  const target = await prisma.person.findUniqueOrThrow({ where: { id: personId } });
  if (directory.ownerId(guild.serverId) === target.discordId) throw new CannotRemove("owner");
  const held = new Set(directory.roles(guild.serverId, target.discordId));
  if (guild.roles.some((r) => held.has(r.roleId))) throw new CannotRemove("holds-role");
  const mine = await guildStanding(directory, actor, guildId);
  const theirs = await guildStanding(directory, { kind: "person", person: target }, guildId);
  if (STANDINGS.indexOf(theirs.standing) >= STANDINGS.indexOf(mine.standing)) throw new CannotRemove("standing");

  await withAudit(
    actor,
    (places: number) => ({
      action: "member.remove",
      guildId,
      subjectIds: [personId],
      targetIds: [personId],
      change: { places },
      texts: reason ? [{ kind: "reason", text: reason }] : undefined,
    }),
    async (tx) => {
      await lockPersonCharacters(tx, personId);
      const member = await tx.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } } });
      if (member?.status !== "APPROVED" && member?.status !== "PENDING") throw new CannotRemove("not-member");
      const now = new Date();
      const where = { personId, endedAt: null, team: { guildId } };
      const places = await tx.teamMember.findMany({ where, select: { id: true } });
      await tx.rosterCharacter.updateMany({ where: { teamMemberId: { in: places.map((p) => p.id) }, endedAt: null }, data: { endedAt: now } });
      await tx.teamMember.updateMany({ where: { id: { in: places.map((p) => p.id) } }, data: { endedAt: now, endedById: by, endReason: "REMOVED_FROM_GUILD" } });
      await tx.guildMember.update({ where: { id: member.id }, data: { status: "LEFT", leftAt: now, removedById: by } });
      await releaseNamesInGuild(tx, personId, guildId);
      return places.length;
    },
  );
}
