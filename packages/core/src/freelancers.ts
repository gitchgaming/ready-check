import { prisma } from "./db.js";
import { requireFeature } from "./features.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { DryRun, type Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { undoNoticesInTx } from "./notices.js";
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
export type FreelancerTeamsChoice = "all" | "later" | string[];
/**
 * `later` (Decide later) is limited with no teams: in the guild, but on no
 * team's Freelancers until an officer picks their teams. Never any team.
 */
export type FreelancerLimit = { limited: false } | { limited: true; teamIds: string[]; later?: true };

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
  if (choice === "later") return { limited: true, teamIds: [], later: true };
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
  if (limit.later) {
    // Decide later needs a team to decide on: in a guild with none, both doors send "all", so this is a race.
    const any = await tx.team.findFirst({ where: { guildId, removedAt: null }, select: { id: true } });
    if (!any) throw new TeamRemoved();
    return limit;
  }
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
  if (limit.teamIds.length > 0) await tx.guildFreelancerTeam.createMany({
    data: limit.teamIds.map((teamId) => ({ guildId: row.guildId, guildFreelancerId: row.id, teamId, addedById: by, addedAt: now })),
  });
  return tx.guildFreelancer.update({ where: { id: row.id }, data: { limited: true, limitSetAt: now } });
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
  return tx.guildFreelancer.update({ where: { id: row.id }, data: { limited: limit.limited, limitSetAt: now, version: { increment: 1 } } });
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
  const row = await tx.guildFreelancer.create({ data: { guildId, personId, addedById: by, addedAt: now, limitSetAt: now } });
  return { row: await writeLimitInTx(tx, row, limit, by, now), started: true };
}

/** With the person's lock held: ends their active guild place, if any. Returns its id. */
export async function endFreelancerInTx(tx: Tx, guildId: string, personId: string, by: string | null, reason: PlaceEndReason, now: Date): Promise<string | undefined> {
  const existing = await activeFreelancer(tx, guildId, personId);
  if (!existing) return undefined;
  await tx.guildFreelancer.update({ where: { id: existing.id }, data: { endedAt: now, endedById: by, endReason: reason, version: { increment: 1 } } });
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
  requireFeature("freelancers");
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
export async function endFreelancer(directory: MemberDirectory, actor: Actor, guildFreelancerId: string, options: { reason?: unknown; version?: number } = {}): Promise<void> {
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
    if (options.version !== undefined && row.version !== options.version) throw new StaleFreelancer();
    const now = new Date();
    await tx.guildFreelancer.update({ where: { id }, data: { endedAt: now, endedById: by, endReason: "FREELANCER_ENDED", version: { increment: 1 } } });
    await endFreelancerTeamsInTx(tx, [id], by, now);
    return {
      result: undefined,
      entry: {
        action: "freelancer.end",
        guildId: row.guildId,
        subjectIds: [row.personId],
        targetIds: [id],
        texts: reason ? [{ kind: "reason", text: reason }] : undefined,
        notify: [{ personId: row.personId }],
      },
    };
  });
}

/**
 * Undo of endFreelancer: a new active row (the ended one stays as history).
 * Refused if they freelance again since, or are no longer an approved
 * member; access is checked in the row's own guild.
 */
export async function restoreFreelancer(
  directory: MemberDirectory,
  actor: Actor,
  guildFreelancerId: string,
  version?: number,
  options: { dryRun?: boolean } = {},
): Promise<GuildFreelancer> {
  const id = asUuid(guildFreelancerId);
  await authorize(directory, actor, "freelancer.manage", { guildFreelancerId: id });
  // Bringing one back makes a Freelancer again: only while they're switched on.
  requireFeature("freelancers");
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
    // An Undo button carries the ended row's version, and works for a day after Remove as Freelancer (feature 4).
    const again = await tx.guildFreelancer.findUniqueOrThrow({ where: { id } });
    if (version !== undefined && (again.version !== version || !again.endedAt)) throw new StaleFreelancer();
    const now = new Date();
    const original = await tx.auditLog.findFirst({ where: { action: "freelancer.end", targetIds: { has: id } }, orderBy: { at: "desc" }, select: { id: true, at: true } });
    if (version !== undefined && (!original || now.getTime() - original.at.getTime() > 24 * 3_600_000)) throw new FreelancerUndoExpired();
    await checkApproved(tx, ended.guildId, ended.personId);
    const current = await activeFreelancer(tx, ended.guildId, ended.personId);
    if (current) throw new AlreadyFreelancer(current.id);
    if (options.dryRun) throw new DryRun();
    const tell = original ? await undoNoticesInTx(tx, original.id) : false;
    const created = await tx.guildFreelancer.create({ data: { guildId: ended.guildId, personId: ended.personId, addedById: by, addedAt: now, limitSetAt: now } });
    // A limit comes back as it was, with its live teams only, and stays a limit with none: never widened.
    const row = ended.limited ? await writeLimitInTx(tx, created, { limited: true, teamIds: live }, by, now) : created;
    return {
      result: row,
      entry: {
        action: "freelancer.restore",
        guildId: ended.guildId,
        subjectIds: [ended.personId],
        targetIds: [row.id, id],
        ...(tell ? { notify: [{ personId: ended.personId, kind: "undone" }] } : {}),
      },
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

// ---------------------------------------------------------------- Pick their teams
// Pick now or Decide later (approve-team-checkboxes-contract.md): an active
// Freelancer with no team to sign up for (decided later, or every chosen
// team removed) gets their teams. Only them: changing a working limit is
// slice 6's "Can sign up for", with Undo.

/** The Freelancer place changed since the picker was drawn (its version). */
/** Undo of Remove as Freelancer a day later (feature 4): the same words as a place's. */
export class FreelancerUndoExpired extends Error {
  constructor() {
    super("It's too late to undo this. Make the change by hand.");
    this.name = "FreelancerUndoExpired";
  }
}

export class StaleFreelancer extends Error {
  constructor() {
    super("Someone changed their teams. Here they are now.");
    this.name = "StaleFreelancer";
  }
}

/** The Freelancer place has ended (removed, left, or no longer a Freelancer). */
export class FreelancerEnded extends Error {
  constructor() {
    super("They're no longer a Freelancer here.");
    this.name = "FreelancerEnded";
  }
}

/** They already have a team to sign up for: Pick their teams is only for those with none. */
export class HasTeams extends Error {
  constructor() {
    super("They can already sign up for a team.");
    this.name = "HasTeams";
  }
}

/** Refusal codes for Pick their teams, worded on the site (`text.roster.pickTeams.refusal`). */
export const PICK_TEAMS_REFUSALS = ["stale", "ended", "has_teams", "team_removed", "bad_request"] as const;
export type PickTeamsRefusal = (typeof PICK_TEAMS_REFUSALS)[number];

export function pickTeamsRefusal(err: unknown): PickTeamsRefusal | null {
  if (err instanceof StaleFreelancer) return "stale";
  if (err instanceof FreelancerEnded || err instanceof NotApprovedMember) return "ended";
  if (err instanceof HasTeams) return "has_teams";
  if (err instanceof TeamRemoved) return "team_removed";
  if (err instanceof InvalidPlaceType) return "bad_request";
  return null;
}

const hasNoTeam = { limited: true, teams: { none: { endedAt: null, team: { removedAt: null } } } } as const;

export interface FreelancerWithNoTeam {
  guildFreelancerId: string;
  personId: string;
  discordId: string;
  displayName: string;
  version: number;
  /** Their first live character, as rosters name people. */
  character: string | null;
}

/** The guild's active Freelancers with no team to sign up for, behind freelancer.manage. Oldest first. */
export async function freelancersWithNoTeam(directory: MemberDirectory, actor: Actor, guildId: string): Promise<FreelancerWithNoTeam[]> {
  const id = asUuid(guildId);
  await authorize(directory, actor, "freelancer.manage", { guildId: id });
  const rows = await prisma.guildFreelancer.findMany({
    where: { guildId: id, endedAt: null, ...hasNoTeam, person: { forgottenAt: null } },
    orderBy: [{ addedAt: "asc" }, { id: "asc" }],
    include: {
      person: {
        select: { id: true, discordId: true, displayName: true, characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1, select: { firstName: true, lastName: true } } },
      },
    },
  });
  return rows.map((r) => {
    const c = r.person.characters[0];
    return {
      guildFreelancerId: r.id,
      personId: r.person.id,
      discordId: r.person.discordId,
      displayName: r.person.displayName,
      version: r.version,
      character: c ? `${c.firstName} ${c.lastName}` : null,
    };
  });
}

/**
 * Pick their teams: "all" or team ids, the same rules and locks as Approve's
 * `teams` (guild row, the chosen teams sorted, the person, then the row,
 * re-read after the locks). The guild comes from the row. Refused for an
 * ended row, a stale version, and anyone who can already sign up for a team.
 */
export async function setFreelancerTeams(
  directory: MemberDirectory,
  actor: Actor,
  guildFreelancerId: unknown,
  rawVersion: unknown,
  teams: unknown,
): Promise<{ row: GuildFreelancer; teamIds: string[] | null }> {
  const id = asUuid(guildFreelancerId);
  await authorize(directory, actor, "freelancer.manage", { guildFreelancerId: id });
  if (teams === "later") throw new InvalidPlaceType();
  const choice = readFreelancerChoice(teams);
  const version = typeof rawVersion === "number" && Number.isInteger(rawVersion) ? rawVersion : -1;
  const by = actorPersonId(actor);
  const first = await prisma.guildFreelancer.findUnique({ where: { id } });
  if (!first) throw new FreelancerEnded();
  return audited(actor, async (tx) => {
    await lockGuildShare(tx, first.guildId);
    const limit = await lockFreelancerChoiceInTx(tx, first.guildId, choice);
    await lockPersonCharacters(tx, first.personId);
    const row = await tx.guildFreelancer.findUniqueOrThrow({ where: { id } });
    if (row.endedAt) throw new FreelancerEnded();
    await checkApproved(tx, row.guildId, row.personId);
    if (row.version !== version) throw new StaleFreelancer();
    const live = await tx.guildFreelancerTeam.findMany({ where: { guildFreelancerId: id, endedAt: null, team: { removedAt: null } }, select: { teamId: true } });
    if (!row.limited || live.length > 0) throw new HasTeams();
    // The ones that once held it (ended), ids only, for the record.
    const before = (await tx.guildFreelancerTeam.findMany({ where: { guildFreelancerId: id }, select: { teamId: true }, distinct: ["teamId"] })).map((t) => t.teamId).sort();
    const now = new Date();
    const updated = await applyLimitInTx(tx, row, limit, by, now);
    const teamIds = limit.limited ? limit.teamIds : null;
    return {
      result: { row: updated, teamIds },
      entry: {
        action: "freelancer.teams",
        guildId: row.guildId,
        subjectIds: [row.personId],
        targetIds: [id],
        change: { before: { limited: true, teamIds: [], previousTeamIds: before }, after: { limited: limit.limited, teamIds: teamIds ?? [] } },
      },
    };
  });
}

/** For the bot's message after Pick their teams: who, where, and the teams they can now sign up for (null: any). */
export async function freelancerTeamsNotice(guildFreelancerId: string): Promise<{ discordId: string; isTest: boolean; guildName: string; teams: string[] | null } | null> {
  const row = await prisma.guildFreelancer.findUnique({
    where: { id: asUuid(guildFreelancerId) },
    select: { endedAt: true, guildId: true, personId: true, guild: { select: { name: true } }, person: { select: { discordId: true, isTest: true, forgottenAt: true } } },
  });
  if (!row || row.endedAt || row.person.forgottenAt) return null;
  return { discordId: row.person.discordId, isTest: row.person.isTest, guildName: row.guild.name, teams: await freelancerLimitOf(row.guildId, row.personId) };
}

export interface FreelancerCandidate {
  personId: string;
  discordId: string;
  displayName: string;
  characters: { id: string; firstName: string; lastName: string; class: string }[];
}

/** Who can be made a Freelancer: the guild's approved members with a live character and no Freelancer place (feature 4's Make a Freelancer). */
export async function freelancerCandidates(directory: MemberDirectory, actor: Actor, guildId: string): Promise<FreelancerCandidate[]> {
  const id = asUuid(guildId);
  await authorize(directory, actor, "freelancer.manage", { guildId: id });
  const [members, active] = await Promise.all([
    prisma.guildMember.findMany({
      where: { guildId: id, status: "APPROVED", person: { forgottenAt: null } },
      include: { person: { include: { characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } } },
    }),
    prisma.guildFreelancer.findMany({ where: { guildId: id, endedAt: null }, select: { personId: true } }),
  ]);
  const freelancing = new Set(active.map((a) => a.personId));
  return members
    .filter((m) => !freelancing.has(m.personId) && m.person.characters.length > 0)
    .map((m) => ({
      personId: m.personId,
      discordId: m.person.discordId,
      displayName: m.person.displayName,
      characters: m.person.characters.map((c) => ({ id: c.id, firstName: c.firstName, lastName: c.lastName, class: c.class })),
    }))
    .sort((a, b) => `${a.characters[0]!.firstName} ${a.characters[0]!.lastName}`.localeCompare(`${b.characters[0]!.firstName} ${b.characters[0]!.lastName}`) || a.personId.localeCompare(b.personId));
}
