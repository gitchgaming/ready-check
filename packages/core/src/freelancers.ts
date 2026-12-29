import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { actorPersonId, audited, cleanReason, InvalidPlaceType, NotApprovedMember, NothingToChange, TeamRemoved } from "./teams.js";
import type { GuildFreelancer, PlaceEndReason } from "./generated/prisma/client.js";

// Feature 3: a Freelancer belongs to the guild, not a team, and can join any
// of its teams. One active GuildFreelancer row per person per guild; ended
// rows stay as history. Locks: the guild row FOR SHARE, then the person
// (lockPersonCharacters), then the rows; every check of membership and of
// an active row comes after the person's lock, which is what serialises
// adding against removeFromGuild. The contract is
// /mnt/project-files/rework/guild-freelancers-contract.md.

export class AlreadyFreelancer extends Error {
  constructor(readonly guildFreelancerId: string) {
    super("They're already a Freelancer in this guild.");
    this.name = "AlreadyFreelancer";
  }
}

/**
 * A door's Freelancer choice: "all" for any team, or the teams checked. A
 * list is a limit even when it names every team. Each door sends "all"
 * exactly when every team its form showed comes back checked, and when the
 * guild had no teams to show; never from an empty or failed list.
 */
export type FreelancerTeamsChoice = "all" | string[];
export type FreelancerLimit = { limited: false } | { limited: true; teamIds: string[] };

/** Far above any real guild's team count; ids beyond it are refused, after duplicates are removed. */
export const TEAMS_MAX = 200;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id.toLowerCase() : NIL_UUID);

async function lockGuildShare(tx: Tx, guildId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${guildId}::uuid FOR SHARE`;
}

/**
 * Reads a door's choice (no locks). Duplicates count once; an id that isn't
 * a UUID reads as no team, so it's refused as removed. Anything but "all"
 * or a list, or more than TEAMS_MAX different ids, is a bad request.
 */
export function readFreelancerChoice(choice: unknown): FreelancerLimit {
  if (choice === "all") return { limited: false };
  if (!Array.isArray(choice)) throw new InvalidPlaceType();
  const ids = [...new Set(choice.map(asUuid))].sort();
  if (ids.length > TEAMS_MAX) throw new InvalidPlaceType();
  return { limited: true, teamIds: ids };
}

/**
 * With the guild row locked and before the person's lock: locks the chosen
 * teams FOR SHARE in sorted order and checks each is a live team of this
 * guild. An empty list, or any chosen team that's gone, is TeamRemoved
 * (naming none), so the officer opens Approve again.
 */
export async function lockFreelancerChoiceInTx(tx: Tx, guildId: string, limit: FreelancerLimit): Promise<FreelancerLimit> {
  if (!limit.limited) return limit;
  if (limit.teamIds.length === 0) throw new TeamRemoved();
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Team" WHERE "id" = ANY(${limit.teamIds}::uuid[]) AND "guildId" = ${guildId}::uuid AND "removedAt" IS NULL
    ORDER BY "id" FOR SHARE`;
  if (rows.length !== limit.teamIds.length) throw new TeamRemoved();
  return limit;
}

/** With the locks held: writes a new Freelancer row's limit. */
async function writeLimitInTx(tx: Tx, row: GuildFreelancer, limit: FreelancerLimit, by: string | null, now: Date): Promise<GuildFreelancer> {
  if (!limit.limited) return row;
  await tx.guildFreelancerTeam.createMany({
    data: limit.teamIds.map((teamId) => ({ guildId: row.guildId, guildFreelancerId: row.id, teamId, addedById: by, addedAt: now })),
  });
  return tx.guildFreelancer.update({ where: { id: row.id }, data: { limited: true } });
}

/**
 * With the locks held: sets an active Freelancer row's limit to this one,
 * ending chosen teams it drops (LIMIT_CHANGED) and adding new ones, so a
 * decision's audit entry always says what the row now holds.
 */
export async function applyLimitInTx(tx: Tx, row: GuildFreelancer, limit: FreelancerLimit, by: string | null, now: Date): Promise<GuildFreelancer> {
  const keep = limit.limited ? limit.teamIds : [];
  await tx.guildFreelancerTeam.updateMany({
    where: { guildFreelancerId: row.id, endedAt: null, teamId: { notIn: keep } },
    data: { endedAt: now, endedById: by, endReason: "LIMIT_CHANGED" },
  });
  const live = new Set((await tx.guildFreelancerTeam.findMany({ where: { guildFreelancerId: row.id, endedAt: null }, select: { teamId: true } })).map((r) => r.teamId));
  const add = keep.filter((teamId) => !live.has(teamId));
  if (add.length > 0) {
    await tx.guildFreelancerTeam.createMany({ data: add.map((teamId) => ({ guildId: row.guildId, guildFreelancerId: row.id, teamId, addedById: by, addedAt: now })) });
  }
  return row.limited === limit.limited ? row : tx.guildFreelancer.update({ where: { id: row.id }, data: { limited: limit.limited } });
}

/** With the person's lock held: ends a Freelancer row's chosen teams, as its place ends. */
export async function endFreelancerTeamsInTx(tx: Tx, guildFreelancerIds: string[], by: string | null, now: Date): Promise<void> {
  if (guildFreelancerIds.length === 0) return;
  await tx.guildFreelancerTeam.updateMany({
    where: { guildFreelancerId: { in: guildFreelancerIds }, endedAt: null },
    data: { endedAt: now, endedById: by, endReason: "FREELANCER_ENDED" },
  });
}

/** The person's active guild place, read after their lock. */
export function activeFreelancer(tx: Tx, guildId: string, personId: string): Promise<GuildFreelancer | null> {
  return tx.guildFreelancer.findFirst({ where: { guildId, personId, endedAt: null } });
}

/**
 * For joins.ts (approving as Freelancer, auto-approve) and this file, with
 * the person's lock already held: starts their guild place, or returns the
 * one they have. by is null for Ready Check.
 */
export async function startFreelancerInTx(
  tx: Tx,
  guildId: string,
  personId: string,
  by: string | null,
  now: Date,
  limit: FreelancerLimit = { limited: false },
): Promise<{ row: GuildFreelancer; started: boolean }> {
  const existing = await activeFreelancer(tx, guildId, personId);
  if (existing) return { row: existing, started: false };
  const row = await tx.guildFreelancer.create({ data: { guildId, personId, addedById: by, addedAt: now } });
  return { row: await writeLimitInTx(tx, row, limit, by, now), started: true };
}

/** With the person's lock held: ends their active guild place, if any. Returns its id. */
export async function endFreelancerInTx(tx: Tx, guildId: string, personId: string, by: string | null, reason: PlaceEndReason, now: Date): Promise<string | undefined> {
  const existing = await activeFreelancer(tx, guildId, personId);
  if (!existing) return undefined;
  await tx.guildFreelancer.update({ where: { id: existing.id }, data: { endedAt: now, endedById: by, endReason: reason } });
  await endFreelancerTeamsInTx(tx, [existing.id], by, now);
  return existing.id;
}

async function checkApproved(tx: Tx, guildId: string, personId: string): Promise<void> {
  const member = await tx.guildMember.findUnique({
    where: { guildId_personId: { guildId, personId } },
    include: { person: { select: { forgottenAt: true } } },
  });
  if (member?.status !== "APPROVED" || member.person.forgottenAt) throw new NotApprovedMember();
}

/** Makes an approved member a Freelancer for the whole guild. Adding someone who already is returns their row. */
export async function addFreelancer(directory: MemberDirectory, actor: Actor, input: { guildId: string; personId: string }): Promise<GuildFreelancer> {
  const guildId = asUuid(input.guildId);
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "freelancer.manage", { guildId, personId });
  const by = actorPersonId(actor);
  return audited(actor, async (tx) => {
    await lockGuildShare(tx, guildId);
    await lockPersonCharacters(tx, personId);
    await checkApproved(tx, guildId, personId);
    const { row, started } = await startFreelancerInTx(tx, guildId, personId, by, new Date());
    if (!started) throw new NothingToChange(row);
    return { result: row, entry: { action: "freelancer.add", guildId, subjectIds: [personId], targetIds: [row.id] } };
  });
}

/** Ends a guild Freelancer place (FREELANCER_ENDED), the reason only in AuditText. Ending an ended one does nothing. */
export async function endFreelancer(directory: MemberDirectory, actor: Actor, guildFreelancerId: string, options: { reason?: unknown } = {}): Promise<void> {
  const id = asUuid(guildFreelancerId);
  await authorize(directory, actor, "freelancer.manage", { guildFreelancerId: id });
  const reason = cleanReason(options.reason);
  const by = actorPersonId(actor);
  await audited(actor, async (tx) => {
    const first = await tx.guildFreelancer.findUniqueOrThrow({ where: { id } });
    // Guild row first, as add and restore take it, then the person.
    await lockGuildShare(tx, first.guildId);
    await lockPersonCharacters(tx, first.personId);
    const row = await tx.guildFreelancer.findUniqueOrThrow({ where: { id } });
    if (row.endedAt) throw new NothingToChange(undefined);
    const now = new Date();
    await tx.guildFreelancer.update({ where: { id }, data: { endedAt: now, endedById: by, endReason: "FREELANCER_ENDED" } });
    await endFreelancerTeamsInTx(tx, [id], by, now);
    return {
      result: undefined,
      entry: {
        action: "freelancer.end",
        guildId: row.guildId,
        subjectIds: [row.personId],
        targetIds: [id],
        texts: reason ? [{ kind: "reason", text: reason }] : undefined,
      },
    };
  });
}

/**
 * Undo of endFreelancer: a new active row (the ended one stays as history).
 * Refused if they freelance again since, or are no longer an approved
 * member; access is checked in the row's own guild.
 */
export async function restoreFreelancer(directory: MemberDirectory, actor: Actor, guildFreelancerId: string): Promise<GuildFreelancer> {
  const id = asUuid(guildFreelancerId);
  await authorize(directory, actor, "freelancer.manage", { guildFreelancerId: id });
  const by = actorPersonId(actor);
  const ended = await prisma.guildFreelancer.findUniqueOrThrow({ where: { id } });
  return audited(actor, async (tx) => {
    await lockGuildShare(tx, ended.guildId);
    // The old limit's teams (the rows that ended with it), FOR SHARE in sorted order, before the person.
    const lastTeams = ended.limited && ended.endedAt
      ? (await tx.guildFreelancerTeam.findMany({ where: { guildFreelancerId: id, endedAt: ended.endedAt, endReason: "FREELANCER_ENDED" }, select: { teamId: true } })).map((t) => t.teamId).sort()
      : [];
    const live = lastTeams.length
      ? (await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Team" WHERE "id" = ANY(${lastTeams}::uuid[]) AND "removedAt" IS NULL ORDER BY "id" FOR SHARE`).map((t) => t.id)
      : [];
    await lockPersonCharacters(tx, ended.personId);
    await checkApproved(tx, ended.guildId, ended.personId);
    const current = await activeFreelancer(tx, ended.guildId, ended.personId);
    if (current) throw new AlreadyFreelancer(current.id);
    const now = new Date();
    const created = await tx.guildFreelancer.create({ data: { guildId: ended.guildId, personId: ended.personId, addedById: by, addedAt: now } });
    // A limit comes back as it was, with its live teams only, and stays a limit with none: never widened.
    const row = ended.limited ? await writeLimitInTx(tx, created, { limited: true, teamIds: live }, by, now) : created;
    return {
      result: row,
      entry: { action: "freelancer.restore", guildId: ended.guildId, subjectIds: [ended.personId], targetIds: [row.id, id] },
    };
  });
}

/**
 * For a decision's result line (both doors), after it commits: a guild
 * Freelancer's live chosen team names, A to Z, or null for any team (and
 * when they hold no active Freelancer place).
 */
export async function freelancerLimitOf(guildId: string, personId: string): Promise<string[] | null> {
  const row = await prisma.guildFreelancer.findFirst({
    where: { guildId, personId, endedAt: null },
    select: { limited: true, teams: { where: { endedAt: null, team: { removedAt: null } }, select: { team: { select: { name: true, nameKey: true } } } } },
  });
  if (!row?.limited) return null;
  return row.teams.map((t) => t.team).sort((a, b) => a.nameKey.localeCompare(b.nameKey, "en")).map((t) => t.name);
}
