import { prisma } from "./db.js";
import { FeatureOff } from "./features.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { DryRun, withAudit, wouldWork, type Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { clearBroughtInInTx } from "./callOuts.js";
import { activeFreelancer, AlreadyFreelancer, FreelancerUndoExpired, restoreFreelancer, StaleFreelancer, startFreelancerInTx } from "./freelancers.js";
import { undoNoticesInTx } from "./notices.js";
import {
  actorPersonId,
  AlreadyOnTeam,
  CannotRemove,
  InvalidPlaceType,
  InvalidReason,
  InvalidReviewDate,
  InvalidRoster,
  lockGuildShare,
  MainElsewhere,
  NotApprovedMember,
  NotATrial,
  pickRestoredMain,
  PlaceEnded,
  RemovalChanged,
  StalePlace,
  TeamRemoved,
} from "./teams.js";
import type { TeamMember, WowClass } from "./generated/prisma/client.js";

// Feature 4, slice 1: the Undos of Add and Take off, who can be added, and
// the one list of refusals both doors word. Locks go guild row (FOR SHARE),
// then the teams in sorted id order (FOR SHARE), then the person, then the
// rows, like every step that touches a team and a guild place. An Undo works
// for UNDO_HOURS after the change, read from its audit row, and only while
// the place's version is the one the button carries. The contract is
// /mnt/project-files/rework/e6-5-manage-people-contract.md.

export const UNDO_HOURS = 24;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id.toLowerCase() : NIL_UUID);

export { StalePlace } from "./teams.js";

export class UndoExpired extends Error {
  constructor() {
    super("It's too late to undo this. Make the change by hand.");
    this.name = "UndoExpired";
  }
}

export type CantUndoWhy = "placed_again" | "team_removed" | "not_member" | "no_free_main" | "no_character" | "not_undoable" | "freelancer_again";

/** Why an Undo can't work, in the words both doors show. */
export function cantUndoWords(why: CantUndoWhy, team?: string, character?: string): string {
  switch (why) {
    case "placed_again":
      return `Can't undo: they've been placed on ${team ?? "that team"} again.`;
    case "team_removed":
      return `Can't undo: ${team ?? "that team"} was removed.`;
    case "not_member":
      return "Can't undo: they're no longer in the guild.";
    case "no_free_main":
      return `Can't undo: ${character ?? "their main"} is now the main on ${team ?? "another team"}, and they have no other character to use.`;
    case "no_character":
      return "Can't undo: they have no character left to use.";
    case "freelancer_again":
      return "Can't undo: they're a Freelancer again already.";
    case "not_undoable":
      return "That change can't be undone.";
  }
}

export class CannotUndo extends Error {
  constructor(
    readonly why: CantUndoWhy,
    readonly team?: string,
    readonly character?: string,
  ) {
    super(cantUndoWords(why, team, character));
    this.name = "CannotUndo";
  }
}

/** Every refusal an Add, Take off or Undo gives, as one list that both doors word. */
export const PLACE_REFUSALS = [
  "stale",
  "too_late",
  "placed_again",
  "team_removed",
  "not_member",
  "no_free_main",
  "no_character",
  "not_undoable",
  "freelancer_again",
  "already_on_team",
  "main_elsewhere",
  "place_ended",
  "bad_request",
  // The plan's switches: making or bringing back a Freelancer while they're switched off.
  "feature_off",
  // Slice 3: Remove from the guild (removalBlock's reasons, and a list that changed).
  "remove_self",
  "remove_owner",
  "remove_holds_role",
  "remove_standing",
  "removal_changed",
] as const;
export type PlaceRefusalCode = (typeof PLACE_REFUSALS)[number];
export interface PlaceRefusal {
  code: PlaceRefusalCode;
  team?: string;
  character?: string;
}

/** A refusal's code and names, or null for anything that isn't one (which the door treats as an error). */
export function placeRefusal(err: unknown): PlaceRefusal | null {
  if (err instanceof StalePlace || err instanceof StaleFreelancer) return { code: "stale" };
  if (err instanceof UndoExpired || err instanceof FreelancerUndoExpired) return { code: "too_late" };
  if (err instanceof CannotUndo) return { code: err.why, ...(err.team ? { team: err.team } : {}), ...(err.character ? { character: err.character } : {}) };
  if (err instanceof TeamRemoved) return { code: "team_removed" };
  if (err instanceof NotApprovedMember) return { code: "not_member" };
  if (err instanceof AlreadyOnTeam) return { code: "already_on_team" };
  if (err instanceof AlreadyFreelancer) return { code: "freelancer_again" };
  if (err instanceof MainElsewhere) return { code: "main_elsewhere", ...(err.teamName ? { team: err.teamName } : {}) };
  if (err instanceof PlaceEnded) return { code: "place_ended" };
  if (err instanceof FeatureOff) return { code: "feature_off" };
  if (err instanceof RemovalChanged) return { code: "removal_changed" };
  if (err instanceof CannotRemove) return { code: err.reason === "not-member" ? "not_member" : err.reason === "self" ? "remove_self" : err.reason === "owner" ? "remove_owner" : err.reason === "holds-role" ? "remove_holds_role" : "remove_standing" };
  if (err instanceof InvalidRoster || err instanceof InvalidPlaceType || err instanceof NotATrial || err instanceof InvalidReviewDate || err instanceof InvalidReason) {
    return { code: "bad_request" };
  }
  return null;
}

/** The change's audit row, if it's still within the Undo window. */
async function changeRow(tx: Tx | typeof prisma, action: string, targetId: string, now: Date): Promise<{ id: string; at: Date; change: unknown }> {
  const row = await tx.auditLog.findFirst({ where: { action, targetIds: { has: targetId } }, orderBy: { at: "desc" }, select: { id: true, at: true, change: true } });
  if (!row) throw new CannotUndo("not_undoable");
  if (now.getTime() - row.at.getTime() > UNDO_HOURS * 3_600_000) throw new UndoExpired();
  return row;
}

/** Locks teams FOR SHARE in sorted id order and returns the live ones. */
async function lockTeamsShare(tx: Tx, teamIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(teamIds)].sort();
  if (ids.length === 0) return new Set();
  const rows = await tx.$queryRaw<{ id: string; removedAt: Date | null }[]>`
    SELECT "id", "removedAt" FROM "Team" WHERE "id" = ANY(${ids}::uuid[]) ORDER BY "id" FOR SHARE`;
  return new Set(rows.filter((r) => !r.removedAt).map((r) => r.id));
}

async function stillApproved(tx: Tx, guildId: string, personId: string): Promise<boolean> {
  const member = await tx.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } }, include: { person: { select: { forgottenAt: true } } } });
  return member?.status === "APPROVED" && !member.person.forgottenAt;
}

/**
 * The Undo of Take off: brings back a place that endPlace ended
 * (REMOVED_FROM_TEAM only, since an Undo id can be forged), with its type,
 * review date and the roster characters still live. A main that's gone, or
 * is the main elsewhere now, gives way to their oldest free character, and
 * comes back as an alt if it's live. Refused if they're on the team again,
 * no longer in the guild, the team was removed, or no character is free.
 */
export async function restorePlace(directory: MemberDirectory, actor: Actor, teamMemberId: string, version: number, options: { dryRun?: boolean } = {}): Promise<TeamMember> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  const first = await prisma.teamMember.findUnique({ where: { id }, include: { team: true } });
  if (!first) throw new CannotUndo("not_undoable");
  const guildId = first.team.guildId;
  return withAudit(
    actor,
    (r: { place: TeamMember; undoOf: string; mainId: string; tell: boolean }) => ({
      action: "roster.restore",
      guildId,
      teamId: first.teamId,
      subjectIds: [first.personId],
      targetIds: [id],
      change: { undoOf: r.undoOf, mainId: r.mainId },
      ...(r.tell ? { notify: [{ personId: first.personId, kind: "undone" }] } : {}),
    }),
    async (tx) => {
      await lockGuildShare(tx, guildId);
      const live = await lockTeamsShare(tx, [first.teamId]);
      await lockPersonCharacters(tx, first.personId);
      const place = await tx.teamMember.findUniqueOrThrow({ where: { id } });
      if (place.version !== version) throw new StalePlace();
      if (!place.endedAt || place.endReason !== "REMOVED_FROM_TEAM") throw new CannotUndo("not_undoable");
      const now = new Date();
      const original = await changeRow(tx, "roster.end", id, now);
      if (!live.has(first.teamId)) throw new CannotUndo("team_removed", first.team.name);
      if (!(await stillApproved(tx, guildId, place.personId))) throw new CannotUndo("not_member");
      const again = await tx.teamMember.findFirst({ where: { teamId: first.teamId, personId: place.personId, endedAt: null } });
      if (again) throw new CannotUndo("placed_again", first.team.name);
      const rows = await tx.rosterCharacter.findMany({
        where: { teamMemberId: id, endedAt: place.endedAt, character: { removedAt: null } },
        orderBy: [{ addedAt: "asc" }, { id: "asc" }],
        include: { character: true },
      });
      const { mainRow, newCharacter, oldMain, elsewhere } = await pickRestoredMain(tx, guildId, place.personId, rows);
      if (!mainRow && !newCharacter) {
        if (oldMain && elsewhere.has(oldMain.characterId)) throw new CannotUndo("no_free_main", elsewhere.get(oldMain.characterId), oldMain.character.firstName);
        throw new CannotUndo("no_character");
      }
      const restored = await tx.teamMember.update({ where: { id }, data: { endedAt: null, endedById: null, endReason: null, version: { increment: 1 } } });
      await clearBroughtInInTx(tx, guildId, place.personId, now);
      // The main first, so the one-main indexes never see two. Alts come back
      // even while alts are switched off: what already exists keeps working,
      // and the switch only refuses making new ones.
      for (const r of [...rows].sort((a, b) => Number(b === mainRow) - Number(a === mainRow))) {
        await tx.rosterCharacter.update({ where: { id: r.id }, data: { endedAt: null, isMain: r === mainRow } });
      }
      if (newCharacter) {
        await tx.rosterCharacter.create({
          data: { teamMemberId: id, teamId: first.teamId, guildId, personId: place.personId, characterId: newCharacter.id, isMain: true },
        });
      }
      if (options.dryRun) throw new DryRun();
      const tell = await undoNoticesInTx(tx, original.id);
      return { place: restored, undoOf: original.id, mainId: newCharacter?.id ?? mainRow!.characterId, tell };
    },
  ).then((r) => r.place);
}

/**
 * The Undo of Add: ends the place (ADD_UNDONE, history only, never
 * restored). If the Add ended their guild Freelancer place and they have
 * none now, a new one starts with the old one's limit, live teams only.
 */
export async function undoAdd(directory: MemberDirectory, actor: Actor, teamMemberId: string, version: number, options: { dryRun?: boolean } = {}): Promise<void> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  const by = actorPersonId(actor);
  const first = await prisma.teamMember.findUnique({ where: { id }, include: { team: true } });
  if (!first) throw new CannotUndo("not_undoable");
  const guildId = first.team.guildId;
  // Audit rows never change, so the Add's row can be read before the locks.
  const original = await changeRow(prisma, "roster.add", id, new Date());
  const endedFreelancerId = (original.change as { endedFreelancerId?: string } | null)?.endedFreelancerId;
  const oldGuildPlace = endedFreelancerId ? await prisma.guildFreelancer.findFirst({ where: { id: endedFreelancerId, guildId, personId: first.personId } }) : null;
  const oldTeams =
    oldGuildPlace?.limited && oldGuildPlace.endedAt
      ? (await prisma.guildFreelancerTeam.findMany({ where: { guildFreelancerId: oldGuildPlace.id, endedAt: oldGuildPlace.endedAt, endReason: "FREELANCER_ENDED" }, select: { teamId: true } })).map((t) => t.teamId)
      : [];
  await withAudit(
    actor,
    (r: { restoredFreelancerId?: string; tell: boolean }) => ({
      action: "roster.undoAdd",
      guildId,
      teamId: first.teamId,
      subjectIds: [first.personId],
      targetIds: [id, ...(r.restoredFreelancerId ? [r.restoredFreelancerId] : [])],
      change: { undoOf: original.id, ...(r.restoredFreelancerId ? { restoredFreelancerId: r.restoredFreelancerId } : {}) },
      ...(r.tell ? { notify: [{ personId: first.personId, kind: "undone" }] } : {}),
    }),
    async (tx) => {
      await lockGuildShare(tx, guildId);
      const live = await lockTeamsShare(tx, [first.teamId, ...oldTeams]);
      await lockPersonCharacters(tx, first.personId);
      const place = await tx.teamMember.findUniqueOrThrow({ where: { id } });
      if (place.version !== version || place.endedAt) throw new StalePlace();
      if (Date.now() - original.at.getTime() > UNDO_HOURS * 3_600_000) throw new UndoExpired();
      const now = new Date();
      await tx.rosterCharacter.updateMany({ where: { teamMemberId: id, endedAt: null }, data: { endedAt: now } });
      await tx.teamMember.update({ where: { id }, data: { endedAt: now, endedById: by, endReason: "ADD_UNDONE", version: { increment: 1 } } });
      let restoredFreelancerId: string | undefined;
      // The Freelancer place the Add ended comes back even while Freelancers
      // are switched off: undoing restores what existed, it makes nothing new.
      if (oldGuildPlace && !(await activeFreelancer(tx, guildId, first.personId)) && (await stillApproved(tx, guildId, first.personId))) {
        const limit = oldGuildPlace.limited ? { limited: true as const, teamIds: oldTeams.filter((t) => live.has(t)).sort() } : { limited: false as const };
        const { row } = await startFreelancerInTx(tx, guildId, first.personId, by, now, limit);
        restoredFreelancerId = row.id;
      }
      if (options.dryRun) throw new DryRun();
      const tell = await undoNoticesInTx(tx, original.id);
      return { restoredFreelancerId, tell };
    },
  );
}

export interface AddCandidateCharacter {
  id: string;
  firstName: string;
  lastName: string;
  class: WowClass;
  /** The team where it's the main now, so it can't be the main here. */
  mainOn?: string;
}

export interface AddCandidate {
  personId: string;
  discordId: string;
  displayName: string;
  /** A guild Freelancer now, so the door offers Keep freelancing. */
  freelancer: boolean;
  /** Live characters, oldest first. */
  characters: AddCandidateCharacter[];
  /** Whether any character is free to be the main here: if not, they're listed apart and can't be picked. */
  canAdd: boolean;
}

/**
 * Who can be added to a team: the guild's approved members not on it, with
 * their live characters and where each is the main. Someone with no free
 * character is listed with canAdd false (the door says why).
 */
export async function addCandidates(directory: MemberDirectory, actor: Actor, teamId: string): Promise<AddCandidate[]> {
  const id = asUuid(teamId);
  await authorize(directory, actor, "roster.manage", { teamId: id });
  const team = await prisma.team.findUniqueOrThrow({ where: { id } });
  if (team.removedAt) throw new TeamRemoved();
  const [members, onTeam, mains, freelancers] = await Promise.all([
    prisma.guildMember.findMany({
      where: { guildId: team.guildId, status: "APPROVED", person: { forgottenAt: null } },
      include: { person: { include: { characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } } },
    }),
    prisma.teamMember.findMany({ where: { teamId: id, endedAt: null }, select: { personId: true } }),
    prisma.rosterCharacter.findMany({ where: { guildId: team.guildId, isMain: true, endedAt: null }, select: { characterId: true, team: { select: { name: true } } } }),
    prisma.guildFreelancer.findMany({ where: { guildId: team.guildId, endedAt: null }, select: { personId: true } }),
  ]);
  const placed = new Set(onTeam.map((p) => p.personId));
  const mainOn = new Map(mains.map((m) => [m.characterId, m.team.name]));
  const freelancing = new Set(freelancers.map((f) => f.personId));
  return members
    .filter((m) => !placed.has(m.personId) && m.person.characters.length > 0)
    .map((m) => {
      const characters = m.person.characters.map((c) => ({
        id: c.id,
        firstName: c.firstName,
        lastName: c.lastName,
        class: c.class,
        ...(mainOn.has(c.id) ? { mainOn: mainOn.get(c.id)! } : {}),
      }));
      return {
        personId: m.personId,
        discordId: m.person.discordId,
        displayName: m.person.displayName,
        freelancer: freelancing.has(m.personId),
        characters,
        canAdd: characters.some((c) => !c.mainOn),
      };
    })
    // Who can be picked first, A to Z; then, apart, those with no free character.
    .sort((a, b) => {
      if (a.canAdd !== b.canAdd) return a.canAdd ? -1 : 1;
      const an = `${a.characters[0]!.firstName} ${a.characters[0]!.lastName}`;
      const bn = `${b.characters[0]!.firstName} ${b.characters[0]!.lastName}`;
      return an.localeCompare(bn) || a.personId.localeCompare(b.personId);
    });
}

/**
 * The Undo of Change type (slice 2): puts the place's type and review date
 * back as they were before its last change, while its version is still the
 * one the change left and within UNDO_HOURS. Only the latest change can be
 * undone; a newer one bumps the version, so its button goes stale.
 */
export async function undoChangeType(directory: MemberDirectory, actor: Actor, teamMemberId: string, version: number, options: { dryRun?: boolean } = {}): Promise<TeamMember> {
  const id = asUuid(teamMemberId);
  await authorize(directory, actor, "roster.manage", { teamMemberId: id });
  const first = await prisma.teamMember.findUnique({ where: { id }, include: { team: true } });
  if (!first) throw new CannotUndo("not_undoable");
  const guildId = first.team.guildId;
  const original = await changeRow(prisma, "roster.type", id, new Date());
  const change = (original.change ?? {}) as { before?: string; after?: string; reviewByBefore?: string | null };
  if ((change.before !== "RAIDER" && change.before !== "TRIAL") || (change.after !== "RAIDER" && change.after !== "TRIAL")) throw new CannotUndo("not_undoable");
  const before = change.before;
  return withAudit(
    actor,
    (r: { place: TeamMember; tell: boolean }) => ({
      action: "roster.typeUndo",
      guildId,
      teamId: first.teamId,
      subjectIds: [first.personId],
      targetIds: [id],
      change: { undoOf: original.id, before: change.after, after: before },
      ...(r.tell ? { notify: [{ personId: first.personId, kind: "undone" }] } : {}),
    }),
    async (tx) => {
      await lockGuildShare(tx, guildId);
      const live = await lockTeamsShare(tx, [first.teamId]);
      await lockPersonCharacters(tx, first.personId);
      const place = await tx.teamMember.findUniqueOrThrow({ where: { id } });
      if (place.version !== version) throw new StalePlace();
      if (place.endedAt) throw new PlaceEnded();
      if (!live.has(first.teamId)) throw new CannotUndo("team_removed", first.team.name);
      if (place.type !== change.after) throw new StalePlace();
      if (Date.now() - original.at.getTime() > UNDO_HOURS * 3_600_000) throw new UndoExpired();
      const reviewBy = before === "TRIAL" ? (change.reviewByBefore ? new Date(change.reviewByBefore) : null) : null;
      const restored = await tx.teamMember.update({ where: { id }, data: { type: before, reviewBy, version: { increment: 1 } } });
      if (options.dryRun) throw new DryRun();
      const tell = await undoNoticesInTx(tx, original.id);
      return { place: restored, tell };
    },
  ).then((r) => r.place);
}

/** Whether an Undo would work now, every check under its locks, changing nothing: true, or the refusal it would give. */
export async function undoCheck(
  directory: MemberDirectory,
  actor: Actor,
  input: { kind: "restore" | "add" | "type"; teamMemberId: string; version: number } | { kind: "freelancer"; guildFreelancerId: string; version: number },
): Promise<true | PlaceRefusal> {
  try {
    if (input.kind === "freelancer") return await wouldWork(() => restoreFreelancer(directory, actor, input.guildFreelancerId, input.version, { dryRun: true }));
    const { teamMemberId, version } = input;
    if (input.kind === "restore") return await wouldWork(() => restorePlace(directory, actor, teamMemberId, version, { dryRun: true }));
    if (input.kind === "type") return await wouldWork(() => undoChangeType(directory, actor, teamMemberId, version, { dryRun: true }));
    return await wouldWork(() => undoAdd(directory, actor, teamMemberId, version, { dryRun: true }));
  } catch (err) {
    const refusal = placeRefusal(err);
    if (!refusal) throw err;
    return refusal;
  }
}
