import { prisma } from "./db.js";
import { FeatureOff, featureOn, requireFeature } from "./features.js";
import { AccessDenied, authorize, guildStanding, mappedLevels, type Actor, type MemberDirectory, type Standing } from "./accessControl.js";
import { withAudit, type Tx } from "./audit.js";
import { AlreadyOnTeam, cleanReason, InvalidPlaceType, InvalidReason, InvalidRoster, MainElsewhere, NotApprovedMember, placeInTx, TeamRemoved } from "./teams.js";
import { applyLimitInTx, freelancerLimitOf, lockFreelancerChoiceInTx, readFreelancerChoice, startFreelancerInTx, type FreelancerLimit, type FreelancerTeamsChoice } from "./freelancers.js";
import { cleanParagraph } from "./guilds.js";
import {
  claimNamesInGuild,
  createCharacterInTx,
  lockPersonCharacters,
  prepareCharacter,
  releaseNamesInGuild,
  type NewCharacter,
  type PreparedCharacter,
} from "./characters.js";
import type { Commitment, GuildMember, MembershipStatus, SpecRole, TeamMemberType } from "./generated/prisma/client.js";

// E3 of phase 1: asking to join a guild, from Discord. A visitor asks with
// their characters (making their first one if they have none), how often
// they can raid and an optional note; it waits for an officer (E4). They
// can take it back. Locks go guild row (FOR NO KEY UPDATE, so E1's name
// claims, which take a key-share lock on it while holding a person's lock,
// never wait on it), then the person (E1's lock), then the membership row,
// the same person-before-membership order as E1 and E2. A future guild
// delete must lock the guild row before any person. The contract is
// /mnt/project-files/rework/e3-join-contract.md.

export const NOTE_MAX = 300;
/** Requests per person in a rolling 24 hours, across every guild. */
export const REQUESTS_PER_DAY = 5;
/** Pending requests a guild may hold. */
export const PENDING_PER_GUILD = 200;
/** Attempts per person per hour, successful or not, so taken names can't be probed without limit. */
export const ATTEMPTS_PER_HOUR = 20;
const ATTEMPT_KEYS = 10_000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type JoinRefusal = "character-needed" | "character-not-needed" | "commitment" | "note" | "wrong-server";
export class InvalidJoin extends Error {
  constructor(readonly reason: JoinRefusal) {
    super(`That request to join isn't valid (${reason}).`);
    this.name = "InvalidJoin";
  }
}

export class GuildGone extends Error {
  constructor() {
    super("This guild no longer exists.");
    this.name = "GuildGone";
  }
}

export class AlreadyPending extends Error {
  constructor() {
    super("Your request to join is already waiting for an officer.");
    this.name = "AlreadyPending";
  }
}

export class AlreadyMember extends Error {
  constructor() {
    super("You're already in this guild.");
    this.name = "AlreadyMember";
  }
}

export type TooManyScope = "attempts" | "person" | "guild" | "cooldown";
export class TooManyRequests extends Error {
  constructor(
    readonly scope: TooManyScope,
    /** With "cooldown": when they may ask again. */
    readonly until?: Date,
  ) {
    super(`Too many requests to join (${scope}).`);
    this.name = "TooManyRequests";
  }
}

export class NotPending extends Error {
  constructor() {
    super("There's no request waiting to take back.");
    this.name = "NotPending";
  }
}

/** E4: the request was decided (or withdrawn) already; byPersonId is the officer, or null. */
export class AlreadyDecided extends Error {
  constructor(
    readonly byPersonId: string | null,
    readonly status: MembershipStatus,
  ) {
    super("That request was already decided.");
    this.name = "AlreadyDecided";
  }
}

/** E4: the press names an older request of the same person; the row now holds a newer one. */
export class StaleRequest extends Error {
  constructor() {
    super("That request was replaced by a newer one.");
    this.name = "StaleRequest";
  }
}

/** E4: they left the Discord server, so they can't be approved (declining still works). */
export class NotInServer extends Error {
  constructor() {
    super("They're no longer in the server.");
    this.name = "NotInServer";
  }
}

/** E4: an officer can't decide their own request; a guild leader can (a new guild may have nobody else). */
export class OwnRequest extends Error {
  constructor() {
    super("Another officer has to decide your request.");
    this.name = "OwnRequest";
  }
}

/** E4: askAgain must be "week" or "now"; teams is only for a Freelancer. */
export class InvalidDecision extends Error {
  constructor(readonly field: "askAgain" | "teams") {
    super(`That decision isn't valid (${field}).`);
    this.name = "InvalidDecision";
  }
}

/** Approving as Freelancer with a team: a Freelancer belongs to the guild (feature 3). */
export class FreelancerNoTeam extends Error {
  constructor() {
    super("A Freelancer joins the guild, not a team: approve with no team.");
    this.name = "FreelancerNoTeam";
  }
}

/**
 * E6.3: every refusal approveRequest and declineRequest can give, as a code
 * both doors word the same (the site's text.ts, the bot's REQ_TEXT).
 */
export const DECISION_REFUSALS = [
  "already_decided",
  "auto_approved",
  "withdrew",
  "no_longer_waiting",
  "replaced",
  "not_in_server",
  "own_request",
  "team_removed",
  "already_on_team",
  "no_characters",
  // Feature 3: a Freelancer belongs to the guild, so approving as one names no team.
  "freelancer_no_team",
  // Their oldest character, which approving onto a team makes the main, is the main on another of the guild's teams.
  "main_elsewhere",
  "bad_reason",
  "bad_request",
  // The plan's switches: approving as a Freelancer while they're switched off.
  "feature_off",
] as const;
export type DecisionRefusalCode = (typeof DECISION_REFUSALS)[number];
export interface DecisionRefusal {
  code: DecisionRefusalCode;
  /** For already_decided: what they decided. */
  status?: "APPROVED" | "DECLINED";
  /** For already_decided: the deciding officer's name, unless they were forgotten. */
  by?: string;
  /** For main_elsewhere: the character's full name, and the team where it's the main (both in this guild). */
  main?: string;
  team?: string;
}

/** A decision's refusal as a code, with who decided; undefined for anything else (access refusals included). */
export async function decisionRefusal(err: unknown): Promise<DecisionRefusal | undefined> {
  if (err instanceof AlreadyDecided) {
    if (err.status === "WITHDRAWN") return { code: "withdrew" };
    if (err.status === "LEFT" || err.status === "PENDING") return { code: "no_longer_waiting" };
    if (err.status === "APPROVED" && !err.byPersonId) return { code: "auto_approved" };
    const by = err.byPersonId
      ? await prisma.person.findUnique({ where: { id: err.byPersonId }, select: { displayName: true, forgottenAt: true } })
      : null;
    return { code: "already_decided", status: err.status, ...(by && !by.forgottenAt ? { by: by.displayName } : {}) };
  }
  if (err instanceof StaleRequest) return { code: "replaced" };
  if (err instanceof NotInServer) return { code: "not_in_server" };
  if (err instanceof OwnRequest) return { code: "own_request" };
  if (err instanceof TeamRemoved) return { code: "team_removed" };
  if (err instanceof AlreadyOnTeam) return { code: "already_on_team" };
  if (err instanceof NotApprovedMember) return { code: "no_longer_waiting" };
  if (err instanceof InvalidRoster) return { code: "no_characters" };
  if (err instanceof InvalidReason) return { code: "bad_reason" };
  if (err instanceof FreelancerNoTeam) return { code: "freelancer_no_team" };
  if (err instanceof MainElsewhere) {
    const c = await prisma.character.findUnique({ where: { id: err.characterId }, select: { firstName: true, lastName: true } });
    return { code: "main_elsewhere", ...(c ? { main: `${c.firstName} ${c.lastName}` } : {}), team: err.teamName };
  }
  if (err instanceof InvalidPlaceType || err instanceof InvalidDecision) return { code: "bad_request" };
  if (err instanceof FeatureOff) return { code: "feature_off" };
  return undefined;
}

/** How long a declined person waits before asking again, unless the officer waives it. */
export const COOLDOWN_DAYS = 7;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : NIL_UUID);
const COMMITMENTS: readonly Commitment[] = ["EVERY_RAID", "WHEN_FREE"];

// ------------------------------------------------------------- attempts

// In memory, like the site's rate limits (D3): one process, one replica,
// reset on deploy; at most ATTEMPT_KEYS people, the oldest forgotten first.
const attempts = new Map<string, number[]>();

/** Forgets every attempt (tests). */
export function resetJoinAttempts(): void {
  attempts.clear();
}

/** Counts one attempt for the person, or throws TooManyRequests("attempts") past the hourly limit. */
function countAttempt(personId: string, now = Date.now()): void {
  const recent = (attempts.get(personId) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= ATTEMPTS_PER_HOUR) {
    attempts.set(personId, recent);
    throw new TooManyRequests("attempts");
  }
  recent.push(now);
  attempts.delete(personId); // re-insert, so the map's order is oldest use first
  attempts.set(personId, recent);
  while (attempts.size > ATTEMPT_KEYS) attempts.delete(attempts.keys().next().value as string);
}

// ------------------------------------------------------------- input

/** A join note: newlines allowed, at most 300 code points, no other hidden characters; empty means none. */
export function cleanJoinNote(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") throw new InvalidJoin("note");
  const text = cleanParagraph(raw, NOTE_MAX);
  if (text === null) throw new InvalidJoin("note");
  return text;
}

function cleanCommitment(raw: unknown): Commitment {
  if (typeof raw !== "string" || !COMMITMENTS.includes(raw as Commitment)) throw new InvalidJoin("commitment");
  return raw as Commitment;
}

/** The guild, which must be in the server the request came from (else wrong-server), or GuildGone. */
async function guildInServer(guildId: string, fromServerId: unknown) {
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { id: true, serverId: true, name: true } });
  if (!guild) throw new GuildGone();
  if (typeof fromServerId !== "string" || guild.serverId !== fromServerId) throw new InvalidJoin("wrong-server");
  return guild;
}

async function lockGuild(tx: Tx, guildId: string): Promise<{ autoApprove: boolean }> {
  const rows = await tx.$queryRaw<{ id: string; autoApprove: boolean }[]>`
    SELECT "id", "autoApprove" FROM "Guild" WHERE "id" = ${guildId}::uuid FOR NO KEY UPDATE`;
  if (rows.length === 0) throw new GuildGone();
  return rows[0]!;
}

/** Refuses while a decline's wait runs. */
function checkCooldown(row: Pick<GuildMember, "status" | "mayAskAgainAt"> | null): void {
  if (row?.status === "DECLINED" && row.mayAskAgainAt && row.mayAskAgainAt.getTime() > Date.now()) {
    throw new TooManyRequests("cooldown", row.mayAskAgainAt);
  }
}

/** Auto-approve's place: Trial for a Raider request (Raider for someone holding a mapped role), Freelancer for a Freelancer one. */
const autoType = (c: Commitment, leads = false): TeamMemberType => (c === "EVERY_RAID" ? (leads ? "RAIDER" : "TRIAL") : "FREE_LANCER");

const actingPersonId = (actor: Actor): string =>
  actor.kind === "person" ? actor.person.id : actor.kind === "agent" ? actor.officer.id : NIL_UUID;

// ------------------------------------------------------------- reads

export interface JoinState {
  guild: { id: string; name: string };
  standing: Standing;
  /** Their own record, whatever roles they hold (GuildStanding's membership): what /join goes by. */
  membership: "VISITOR" | "PENDING" | "MEMBER";
  cacheReady: boolean;
  /** When their pending request was sent. */
  requestedAt?: Date;
  /** E4: while a decline's wait runs, when they may ask again. */
  mayAskAgainAt?: Date;
}

/** What /join should show this person for this guild. Someone who never asked reads as a visitor. */
export async function joinState(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: unknown; fromServerId: unknown },
): Promise<JoinState> {
  const personId = actingPersonId(actor);
  await authorize(directory, actor, "membership.viewOwn", { personId });
  const guild = await guildInServer(asUuid(input.guildId), input.fromServerId);
  const { standing, cacheReady, membership } = await guildStanding(directory, actor, guild.id);
  const row = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: guild.id, personId } } });
  return {
    guild: { id: guild.id, name: guild.name },
    standing,
    membership,
    cacheReady,
    requestedAt: row?.status === "PENDING" ? row.requestedAt : undefined,
    mayAskAgainAt:
      row?.status === "DECLINED" && row.mayAskAgainAt && row.mayAskAgainAt.getTime() > Date.now() ? row.mayAskAgainAt : undefined,
  };
}

/** How many live characters the person has (for /join's step 1). */
export async function liveCharacterCount(personId: string): Promise<number> {
  return prisma.character.count({ where: { personId, removedAt: null } });
}

// ------------------------------------------------------------- changes

export interface JoinInput {
  guildId: unknown;
  /** The Discord server the request came from; the guild must be in it. */
  fromServerId: unknown;
  commitment: unknown;
  note?: unknown;
  /** Their first character, required when they have none and refused when they have some. */
  character?: Omit<NewCharacter, "personId">;
}

/** Asks to join a guild. Returns the pending membership row. */
export async function requestToJoin(directory: MemberDirectory, actor: Actor, input: JoinInput): Promise<GuildMember> {
  const guild = await guildInServer(asUuid(input.guildId), input.fromServerId);
  await authorize(directory, actor, "join.request", { guildId: guild.id });
  const personId = actingPersonId(actor);
  // E4: the cooldown after a decline, before the attempts limiter and any
  // name, so waiting it out costs nothing and probes nothing.
  const before = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: guild.id, personId } } });
  checkCooldown(before);
  countAttempt(personId);

  const commitment = cleanCommitment(input.commitment);
  // Asking as a Freelancer (WHEN_FREE) only while Freelancers are switched on.
  if (commitment !== "EVERY_RAID") requireFeature("freelancers");
  const note = cleanJoinNote(input.note);
  const character: PreparedCharacter | undefined = input.character ? prepareCharacter(input.character) : undefined;
  // A Guild Leader or Officer by role, read from the member cache as they ask
  // (none while it's cold), is always approved at once, as a Raider (owner, 2026-12-30).
  const { standing: asking } = await guildStanding(directory, actor, guild.id);
  const leads = actor.kind === "person" && (asking === "OFFICER" || asking === "GUILD_LEADER");

  return withAudit(
    actor,
    (row: GuildMember & { newCharacter: boolean }) => ({
      action: "join.request",
      guildId: guild.id,
      subjectIds: [personId],
      targetIds: [row.id],
      change: {
        after: {
          status: row.status,
          commitment,
          hasNote: note !== undefined,
          newCharacter: row.newCharacter,
          ...(row.status === "APPROVED" ? { auto: true, ...(leads ? { byRole: true } : {}), type: row.decidedType, ...(row.decidedTeamId ? { teamId: row.decidedTeamId } : {}) } : {}),
        },
      },
    }),
    async (tx) => {
      const { autoApprove: guildAuto } = await lockGuild(tx, guild.id);
      const autoApprove = guildAuto || leads;
      // While several teams are off, auto-approve puts a Raider or Trial on the
      // guild's one team, as Approve does: locked after the guild, before the person.
      const autoTeamId = autoApprove && autoType(commitment, leads) !== "FREE_LANCER" ? await lockOneTeam(tx, guild.id) : undefined;
      await lockPersonCharacters(tx, personId);
      const existing = await tx.guildMember.findUnique({ where: { guildId_personId: { guildId: guild.id, personId } } });
      if (existing?.status === "PENDING") throw new AlreadyPending();
      if (existing?.status === "APPROVED") throw new AlreadyMember();
      checkCooldown(existing);

      const since = new Date(Date.now() - DAY);
      const asked = await tx.auditLog.count({ where: { action: "join.request", subjectIds: { has: personId }, at: { gte: since } } });
      if (asked >= REQUESTS_PER_DAY) throw new TooManyRequests("person");
      const waiting = await tx.guildMember.count({ where: { guildId: guild.id, status: "PENDING" } });
      if (waiting >= PENDING_PER_GUILD) throw new TooManyRequests("guild");

      const live = await tx.character.count({ where: { personId, removedAt: null } });
      if (live === 0 && !character) throw new InvalidJoin("character-needed");
      if (live > 0 && character) throw new InvalidJoin("character-not-needed");

      const now = new Date();
      // E4: with auto-approve on, approved in this transaction, with no team.
      const fresh = {
        status: autoApprove ? ("APPROVED" as const) : ("PENDING" as const),
        commitment,
        joinNote: note ?? null,
        requestedAt: now,
        decidedById: null,
        decidedAt: autoApprove ? now : null,
        decidedType: autoApprove ? autoType(commitment, leads) : null,
        decidedTeamId: autoTeamId ?? null,
        leftAt: null,
        removedById: null,
        // confirmedAsOfficerAt is kept: asking again doesn't undo a leader's confirmation.
        requestChannelId: null,
        requestMessageId: null,
        outcomeUnseen: false,
        mayAskAgainAt: null,
      };
      // The membership row first, so a new character claims its name here too.
      const row = existing
        ? await tx.guildMember.update({ where: { id: existing.id }, data: { ...fresh, version: { increment: 1 } } })
        : await tx.guildMember.create({ data: { guildId: guild.id, personId, ...fresh } });
      if (character) await createCharacterInTx(tx, actor, personId, character);
      else await claimNamesInGuild(tx, personId, guild.id);
      // Feature 3: auto-approved as Freelancer is a guild place, added by Ready Check.
      if (autoApprove && autoType(commitment, leads) === "FREE_LANCER") await startFreelancerInTx(tx, guild.id, personId, null, now);
      if (autoTeamId) {
        // Their main alone: the oldest live character (with alts off, their only one).
        const main = await tx.character.findFirstOrThrow({ where: { personId, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
        await placeInTx(tx, null, { teamId: autoTeamId, personId, type: autoType(commitment, leads), characterIds: [main.id], mainId: main.id }, now);
      }
      return { ...row, newCharacter: character !== undefined };
    },
  ).then(({ newCharacter: _, ...row }) => row);
}

/** Takes back the person's own pending request: WITHDRAWN, names freed; they may ask again. Returns the row. */
export async function withdrawRequest(directory: MemberDirectory, actor: Actor, guildIdRaw: unknown): Promise<GuildMember> {
  const guildId = asUuid(guildIdRaw);
  const personId = actingPersonId(actor);
  await authorize(directory, actor, "join.withdraw", { guildId, personId });
  return withAudit(
    actor,
    (row: GuildMember) => ({
      action: "join.withdraw",
      guildId,
      subjectIds: [personId],
      targetIds: [row.id],
      change: { before: { status: "PENDING" }, after: { status: "WITHDRAWN" } },
    }),
    async (tx) => {
      // No guild, no request to take back.
      await lockGuild(tx, guildId).catch((err: unknown) => {
        throw err instanceof GuildGone ? new NotPending() : err;
      });
      await lockPersonCharacters(tx, personId);
      const row = await tx.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } } });
      if (row?.status !== "PENDING") throw new NotPending();
      const updated = await tx.guildMember.update({
        where: { id: row.id },
        data: { status: "WITHDRAWN", decidedAt: new Date(), decidedById: null, version: { increment: 1 } },
      });
      await releaseNamesInGuild(tx, personId, guildId);
      return updated;
    },
  );
}

// ------------------------------------------------------------- the queue

export interface WaitingRequest {
  memberId: string;
  personId: string;
  /** For the site's directory lookup of their server name; never sent to a page. */
  discordId: string;
  displayName: string;
  commitment: Commitment;
  requestedAt: Date;
  /** requestedAt in milliseconds: what a decision sends back (E6.3). */
  requestedAtMs: number;
  note: string | null;
  /** The officers' post, only when its ids are snowflakes in the guild's own server. */
  post: { serverId: string; channelId: string; messageId: string } | null;
  isTest: boolean;
  /** False only for the officer's own request when they aren't a guild leader (OwnRequest). */
  mayDecide: boolean;
  /** The highest role they hold that the guild maps: their badge, and Approve starts them as a Raider. */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  characters: { id: string; firstName: string; lastName: string; class: string; main: string | null; off: string | null; mainRole: SpecRole | null; offRole: SpecRole | null }[];
}

const SNOWFLAKE = /^\d{17,20}$/;

/**
 * A guild's pending requests, oldest first (whoever has waited longest), for officers (join.decide): who,
 * their characters, Raider or Freelancer, when they asked, their note and
 * the officers' post (E6.3's requests page). The actor's standing is worked
 * out once per list.
 */
export async function listJoinRequests(directory: MemberDirectory, actor: Actor, guildIdRaw: unknown): Promise<WaitingRequest[]> {
  const guildId = asUuid(guildIdRaw);
  await authorize(directory, actor, "join.decide", { guildId });
  const [rows, guild, { standing }] = await Promise.all([
    prisma.guildMember.findMany({
    where: { guildId, status: "PENDING" },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    include: {
      person: {
        select: {
          discordId: true,
          isTest: true,
          displayName: true,
          characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } },
        },
      },
    },
    }),
    prisma.guild.findUniqueOrThrow({ where: { id: guildId }, select: { serverId: true } }),
    guildStanding(directory, actor, guildId),
  ]);
  const me = actingPersonId(actor);
  const levelOf = await mappedLevels(directory, guildId);
  return rows.map((r) => ({
    memberId: r.id,
    personId: r.personId,
    discordId: r.person.discordId,
    displayName: r.person.displayName,
    commitment: r.commitment,
    requestedAt: r.requestedAt,
    requestedAtMs: r.requestedAt.getTime(),
    note: r.joinNote,
    post:
      r.requestChannelId && r.requestMessageId && SNOWFLAKE.test(guild.serverId) && SNOWFLAKE.test(r.requestChannelId) && SNOWFLAKE.test(r.requestMessageId)
        ? { serverId: guild.serverId, channelId: r.requestChannelId, messageId: r.requestMessageId }
        : null,
    isTest: r.person.isTest,
    mayDecide: r.personId !== me || standing === "GUILD_LEADER",
    lead: levelOf(r.person.discordId),
    characters: r.person.characters.map((c) => ({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      class: c.class,
      main: c.specs.find((s) => s.slot === "MAIN")?.spec ?? null,
      off: c.specs.find((s) => s.slot === "OFF")?.spec ?? null,
      mainRole: c.specs.find((s) => s.slot === "MAIN")?.role ?? null,
      offRole: c.specs.find((s) => s.slot === "OFF")?.role ?? null,
    })),
  }));
}

// ------------------------------------------------------------- decisions (E4)

const TYPES: readonly TeamMemberType[] = ["RAIDER", "TRIAL", "FREE_LANCER"];
const DECISIONS = ["join.approve", "join.decline"] as const;

function cleanRequestedAt(raw: unknown): number {
  const ms = raw instanceof Date ? raw.getTime() : typeof raw === "number" ? raw : NaN;
  if (!Number.isFinite(ms)) throw new StaleRequest();
  return ms;
}

/**
 * The shared start of a decision, inside its transaction: authorized
 * already; locks guild row, then the team (with one), then the person, then
 * the row; refuses a request already decided, a newer request, and an
 * officer deciding their own.
 */
/**
 * While several teams are switched off, the guild's one live team, locked FOR
 * SHARE. Called after the guild row's lock, so the team can't be removed or
 * joined by another while this runs. Undefined with none, or with more than
 * one (a guild from before the switch): nothing guesses a team.
 */
async function lockOneTeam(tx: Tx, guildId: string): Promise<string | undefined> {
  if (featureOn("multipleTeams")) return undefined;
  const live = await tx.team.findMany({ where: { guildId, removedAt: null }, select: { id: true }, take: 2 });
  if (live.length !== 1) return undefined;
  await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${live[0]!.id}::uuid FOR SHARE`;
  return live[0]!.id;
}

async function lockRequest(
  tx: Tx,
  directory: MemberDirectory,
  actor: Actor,
  memberId: string,
  requestedAt: number,
  teamId?: string,
  /** Freelancer team limit: the chosen teams are locked after the guild, before the person. */
  freelancerChoice?: FreelancerLimit,
  /** No team named for a Raider or Trial: use the guild's one team, if several teams are off. */
  oneTeam = false,
): Promise<GuildMember & { limit?: FreelancerLimit; oneTeamId?: string }> {
  const peek = await tx.guildMember.findUnique({ where: { id: memberId }, select: { guildId: true, personId: true } });
  if (!peek) throw new AccessDenied("join.decide", "member-missing");
  await lockGuild(tx, peek.guildId);
  const oneTeamId = !teamId && oneTeam ? await lockOneTeam(tx, peek.guildId) : undefined;
  if (teamId) {
    const team = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Team" WHERE "id" = ${teamId}::uuid FOR SHARE`;
    if (team.length === 0) throw new TeamRemoved();
  }
  const limit = freelancerChoice ? await lockFreelancerChoiceInTx(tx, peek.guildId, freelancerChoice) : undefined;
  await lockPersonCharacters(tx, peek.personId);
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "GuildMember" WHERE "id" = ${memberId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new AccessDenied("join.decide", "member-missing");
  const row = await tx.guildMember.findUniqueOrThrow({ where: { id: memberId } });
  if (row.status !== "PENDING") throw new AlreadyDecided(row.decidedById, row.status);
  if (row.requestedAt.getTime() !== requestedAt) throw new StaleRequest();
  if (row.personId === actingPersonId(actor)) {
    const { standing } = await guildStanding(directory, actor, row.guildId);
    if (standing !== "GUILD_LEADER") throw new OwnRequest();
  }
  return { ...row, ...(limit ? { limit } : {}), ...(oneTeamId ? { oneTeamId } : {}) };
}

export interface ApproveInput {
  memberId: unknown;
  /** The request's requestedAt, as a Date or milliseconds (the button id carries it). */
  requestedAt: unknown;
  type: unknown;
  teamId?: unknown;
  /**
   * Freelancer only: the teams the form showed and those still checked.
   * Left out (today's forms), the Freelancer may sign up for any team.
   */
  teams?: FreelancerTeamsChoice;
}

/**
 * Approves a pending request: APPROVED, the decider and time; with a team,
 * placed on it as that type with every live character, the oldest as main.
 * One transaction: if placing fails, nothing is approved.
 */
export async function approveRequest(directory: MemberDirectory, actor: Actor, input: ApproveInput): Promise<GuildMember> {
  const memberId = asUuid(input.memberId);
  let teamId = input.teamId === undefined || input.teamId === null ? undefined : asUuid(input.teamId);
  // While several teams are switched off, a Raider or Trial goes straight onto
  // the guild's one team: there's no Decide later. It's looked up under the
  // guild's lock (lockRequest), and is the guild's by that lookup.
  const oneTeam = !teamId && input.type !== "FREE_LANCER" && !featureOn("multipleTeams");
  await authorize(directory, actor, "join.decide", { memberId, ...(teamId ? { teamId } : {}) });
  if (typeof input.type !== "string" || !TYPES.includes(input.type as TeamMemberType)) throw new InvalidPlaceType();
  const type = input.type as TeamMemberType;
  if (type === "FREE_LANCER") requireFeature("freelancers");
  const requestedAt = cleanRequestedAt(input.requestedAt);
  // A team limit is a Freelancer's only; with Raider or Trial it's a request neither door sends.
  if (input.teams !== undefined && type !== "FREE_LANCER") throw new InvalidDecision("teams");
  const choice = input.teams !== undefined ? readFreelancerChoice(input.teams) : undefined;
  const by = actingPersonId(actor);
  let limit: FreelancerLimit = { limited: false };
  return withAudit(
    actor,
    (row: GuildMember) => ({
      action: "join.approve",
      guildId: row.guildId,
      ...(teamId ? { teamId } : {}),
      subjectIds: [row.personId],
      targetIds: [row.id],
      change: {
        before: { status: "PENDING" },
        after: {
          status: "APPROVED",
          type,
          teamId: teamId ?? null,
          ...(type === "FREE_LANCER" ? { limited: limit.limited, teamIds: limit.limited ? limit.teamIds : [], ...(limit.limited && limit.later ? { later: true } : {}) } : {}),
        },
      },
    }),
    async (tx) => {
      const locked = await lockRequest(tx, directory, actor, memberId, requestedAt, teamId, choice, oneTeam);
      const { limit: chosen, oneTeamId, ...row } = locked;
      if (oneTeamId) teamId = oneTeamId;
      if (chosen) limit = chosen;
      if (type === "FREE_LANCER" && teamId) throw new FreelancerNoTeam();
      const [guild, person] = await Promise.all([
        tx.guild.findUniqueOrThrow({ where: { id: row.guildId }, select: { serverId: true } }),
        tx.person.findUniqueOrThrow({ where: { id: row.personId }, select: { discordId: true } }),
      ]);
      if (!directory.isMember(guild.serverId, person.discordId)) throw new NotInServer();
      const now = new Date();
      const updated = await tx.guildMember.update({
        where: { id: row.id },
        data: { status: "APPROVED", decidedById: by, decidedAt: now, decidedType: type, decidedTeamId: teamId ?? null, outcomeUnseen: true, version: { increment: 1 } },
      });
      if (teamId) {
        const characters = await tx.character.findMany({
          where: { personId: row.personId, removedAt: null },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { id: true },
        });
        // While alts are switched off, the roster holds their main alone.
        const ids = characters.map((c) => c.id).slice(0, featureOn("alts") ? undefined : 1);
        await placeInTx(tx, by, { teamId, personId: row.personId, type, characterIds: ids, mainId: ids[0] }, now);
      }
      // Feature 3: a Freelancer's place is the guild's, written after the person's lock (lockRequest).
      if (type === "FREE_LANCER") {
        const start = await startFreelancerInTx(tx, row.guildId, row.personId, by, now, limit);
        // A place already there takes this decision's limit, so the audit entry is what it holds.
        if (!start.started) await applyLimitInTx(tx, start.row, limit, by, now);
      }
      return updated;
    },
  );
}

export interface DeclineInput {
  memberId: unknown;
  requestedAt: unknown;
  /** Shown to them; never in AuditLog. */
  reason?: unknown;
  /** "week": they wait 7 days; "now": they may ask again straight away. */
  askAgain: unknown;
}

/** Declines a pending request: DECLINED, names freed, a week's wait unless waived. */
export async function declineRequest(directory: MemberDirectory, actor: Actor, input: DeclineInput): Promise<GuildMember> {
  const memberId = asUuid(input.memberId);
  await authorize(directory, actor, "join.decide", { memberId });
  if (input.askAgain !== "week" && input.askAgain !== "now") throw new InvalidDecision("askAgain");
  const askAgain = input.askAgain;
  const reason = cleanReason(input.reason);
  const requestedAt = cleanRequestedAt(input.requestedAt);
  const by = actingPersonId(actor);
  return withAudit(
    actor,
    (row: GuildMember) => ({
      action: "join.decline",
      guildId: row.guildId,
      subjectIds: [row.personId],
      targetIds: [row.id],
      change: { before: { status: "PENDING" }, after: { status: "DECLINED", askAgain, hasReason: reason !== undefined } },
      texts: reason ? [{ kind: "reason", text: reason, hidden: true }] : [],
    }),
    async (tx) => {
      const row = await lockRequest(tx, directory, actor, memberId, requestedAt);
      const now = new Date();
      const updated = await tx.guildMember.update({
        where: { id: row.id },
        data: {
          status: "DECLINED",
          version: { increment: 1 },
          decidedById: by,
          decidedAt: now,
          decidedType: null,
          decidedTeamId: null,
          outcomeUnseen: true,
          mayAskAgainAt: askAgain === "week" ? new Date(now.getTime() + COOLDOWN_DAYS * DAY) : null,
        },
      });
      await releaseNamesInGuild(tx, row.personId, row.guildId);
      return updated;
    },
  );
}

/** Clears the person's own waiting outcome for a guild (they've seen it). Works with a cold cache. */
export async function markOutcomeSeen(directory: MemberDirectory, actor: Actor, guildIdRaw: unknown): Promise<void> {
  const guildId = asUuid(guildIdRaw);
  const personId = actingPersonId(actor);
  await authorize(directory, actor, "membership.viewOwn", { guildId, personId });
  await prisma.guildMember.updateMany({ where: { guildId, personId, outcomeUnseen: true }, data: { outcomeUnseen: false, version: { increment: 1 } } });
}

// ------------------------------------------------------------- the bot's post (join.notify)
//
// Internal reads and bookkeeping for apps/bot/src/lib/joinPosts.ts only,
// the system job join.notify (an import-guard test keeps them there, never
// a site route). No actor: a system job never passes the action table, and
// these change no one's standing: where a post went, and whether an
// outcome reached them.

export interface RequestForPost {
  memberId: string;
  guildId: string;
  guildName: string;
  serverId: string;
  alertsChannelId: string | null;
  personId: string;
  discordId: string;
  displayName: string;
  isTest: boolean;
  /** The person asked to be forgotten (or was a removed ghost): every name, the note and the characters are left out. */
  forgotten: boolean;
  status: MembershipStatus;
  commitment: Commitment;
  note: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
  /** The deciding officer, or null for none or one who was forgotten since. */
  decidedBy: { id: string; displayName: string; discordId: string } | null;
  /** The officer who removed them from the guild (status LEFT), or null for none or one who was forgotten since. */
  removedBy: { id: string; displayName: string; discordId: string } | null;
  decidedType: TeamMemberType | null;
  decidedTeam: { id: string; name: string; channelId?: string | null; reviewBy?: Date | null } | null;
  /** A Freelancer approved for some teams: their names as decided, A to Z (removed teams too); null for any team. */
  decidedLimit: string[] | null;
  /** True when approved with no officer (auto-approve). */
  auto: boolean;
  mayAskAgainAt: Date | null;
  /** The decline's reason, from AuditText; only for the DM. */
  reason: string | null;
  requestChannelId: string | null;
  requestMessageId: string | null;
  outcomeUnseen: boolean;
  characters: { id: string; firstName: string; lastName: string; class: string; main: string | null; off: string | null }[];
}

/** Everything one request's post and DM show, read fresh by id. */
export async function requestForPost(memberIdRaw: unknown): Promise<RequestForPost | undefined> {
  const memberId = asUuid(memberIdRaw);
  const row = await prisma.guildMember.findUnique({
    where: { id: memberId },
    include: {
      guild: { select: { name: true, serverId: true, alertsChannelId: true } },
      person: {
        select: {
          discordId: true,
          displayName: true,
          isTest: true,
          forgottenAt: true,
          characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } },
        },
      },
    },
  });
  if (!row) return undefined;
  const forgotten = row.person.forgottenAt !== null;
  const officer = async (id: string | null) => {
    if (!id) return null;
    const p = await prisma.person.findUnique({ where: { id }, select: { id: true, displayName: true, discordId: true, forgottenAt: true } });
    return p && !p.forgottenAt ? { id: p.id, displayName: p.displayName, discordId: p.discordId } : null;
  };
  const limitOf = async (): Promise<string[] | null> => {
    if (row.decidedType !== "FREE_LANCER" || !row.decidedAt) return null;
    // The limit as decided, from the decision's own audit entry, so the post keeps it as it was.
    const entry = await prisma.auditLog.findFirst({
      where: { action: "join.approve", targetIds: { has: row.id }, at: { gte: new Date(row.decidedAt.getTime() - 60_000) } },
      orderBy: { at: "desc" },
      select: { change: true },
    });
    const after = (entry?.change as { after?: { limited?: unknown; teamIds?: unknown; later?: unknown } } | null)?.after;
    if (after?.limited !== true || !Array.isArray(after.teamIds)) return null;
    // Decided later: their teams as picked since (Pick their teams), or none yet; never any team.
    if (after.later === true) {
      if (row.status !== "APPROVED") return [];
      return (await freelancerLimitOf(row.guildId, row.personId)) ?? null;
    }
    const ids = after.teamIds.filter((id): id is string => typeof id === "string");
    const teams = await prisma.team.findMany({ where: { id: { in: ids } }, select: { name: true, nameKey: true } });
    return teams.sort((a, b) => a.nameKey.localeCompare(b.nameKey, "en")).map((t) => t.name);
  };
  const [decider, remover, team, decision, decidedLimit] = await Promise.all([
    officer(row.decidedById),
    // Only for a request that ended undecided: a decided post keeps its decision.
    row.status === "LEFT" && row.decidedType === null ? officer(row.removedById) : null,
    row.decidedTeamId
      ? prisma.team
          .findUnique({
            where: { id: row.decidedTeamId },
            select: { id: true, name: true, channelId: true, members: { where: { personId: row.personId, endedAt: null }, select: { reviewBy: true }, take: 1 } },
          })
          .then((t) => (t ? { id: t.id, name: t.name, channelId: t.channelId, reviewBy: t.members[0]?.reviewBy ?? null } : null))
      : null,
    row.status === "DECLINED" && row.decidedAt
      ? prisma.auditLog.findFirst({
          where: { action: "join.decline", targetIds: { has: row.id }, at: { gte: new Date(row.decidedAt.getTime() - 60_000) } },
          orderBy: { at: "desc" },
          include: { texts: { where: { kind: "reason" } } },
        })
      : null,
    limitOf(),
  ]);
  return {
    memberId: row.id,
    guildId: row.guildId,
    guildName: row.guild.name,
    serverId: row.guild.serverId,
    alertsChannelId: row.guild.alertsChannelId,
    personId: row.personId,
    // Blank once forgotten, so no post or DM can mention or find them.
    discordId: forgotten ? "" : row.person.discordId,
    displayName: forgotten ? "" : row.person.displayName,
    isTest: row.person.isTest,
    forgotten,
    status: row.status,
    commitment: row.commitment,
    note: forgotten ? null : row.joinNote,
    requestedAt: row.requestedAt,
    decidedAt: row.decidedAt,
    decidedBy: decider,
    removedBy: remover,
    decidedType: row.decidedType,
    decidedTeam: team,
    decidedLimit,
    auto: (row.status === "APPROVED" || row.status === "LEFT") && row.decidedType !== null && row.decidedById === null && row.decidedAt !== null,
    mayAskAgainAt: row.mayAskAgainAt,
    reason: forgotten ? null : (decision?.texts[0]?.text ?? null),
    requestChannelId: row.requestChannelId,
    requestMessageId: row.requestMessageId,
    outcomeUnseen: row.outcomeUnseen,
    characters: (forgotten ? [] : row.person.characters).map((c) => ({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      class: c.class,
      main: c.specs.find((s) => s.slot === "MAIN")?.spec ?? null,
      off: c.specs.find((s) => s.slot === "OFF")?.spec ?? null,
    })),
  };
}

/**
 * Stores where this request's post went, only if it has none yet and the
 * row still holds this request. False when another post won: the caller
 * deletes its extra message.
 */
export async function recordRequestPost(memberId: string, requestedAt: Date, channelId: string, messageId: string): Promise<boolean> {
  const { count } = await prisma.guildMember.updateMany({
    where: { id: memberId, requestedAt, requestMessageId: null },
    data: { requestChannelId: channelId, requestMessageId: messageId, version: { increment: 1 } },
  });
  return count === 1;
}

/** Forgets a post that's gone (Discord's Unknown Message), so a pending request is posted again. */
export async function forgetRequestPost(memberId: string, messageId: string): Promise<void> {
  await prisma.guildMember.updateMany({
    where: { id: memberId, requestMessageId: messageId },
    data: { requestChannelId: null, requestMessageId: null, version: { increment: 1 } },
  });
}

/** Marks an outcome delivered (the DM went, or a reply carried it), only for the request decided at decidedAt. */
export async function outcomeDelivered(memberId: string, decidedAt: Date): Promise<void> {
  await prisma.guildMember.updateMany({ where: { id: memberId, decidedAt, outcomeUnseen: true }, data: { outcomeUnseen: false, version: { increment: 1 } } });
}

/** The person's outcomes still waiting for a reply to carry them (one indexed read). */
export async function waitingOutcomes(discordId: string): Promise<string[]> {
  const rows = await prisma.guildMember.findMany({
    where: { outcomeUnseen: true, person: { discordId } },
    orderBy: { decidedAt: "asc" },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** For the boot sweep: a server's pending requests (posted or not), its posted requests decided in the last day, and the last day's outcomes no DM delivered. */
export async function requestsToRedraw(serverId: string, now = new Date()): Promise<string[]> {
  const rows = await prisma.guildMember.findMany({
    where: {
      guild: { serverId },
      OR: [
        { status: "PENDING", guild: { alertsChannelId: { not: null } } },
        { requestMessageId: { not: null }, decidedAt: { gte: new Date(now.getTime() - DAY) } },
        // A request that ended with no decision: removed from the guild, or a removed ghost.
        { requestMessageId: { not: null }, decidedAt: null, leftAt: { gte: new Date(now.getTime() - DAY) } },
        // A decision whose DM a restart may have cut off.
        { outcomeUnseen: true, decidedAt: { gte: new Date(now.getTime() - DAY) } },
      ],
    },
    orderBy: { requestedAt: "asc" },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** The change actions the post follows; their first target is the request (GuildMember) row. */
export const POST_ACTIONS = ["join.request", "join.withdraw", ...DECISIONS] as const;

/**
 * Changes that can end a request with no decision, naming people, not
 * requests: removing someone from the guild, and /ghosts remove (which
 * forgets them). Their posts are redrawn too.
 */
export const PEOPLE_ACTIONS = ["member.remove", "ghosts.remove"] as const;

/** For joinPosts.ts: the guild's undecided requests by these people that have a post, oldest first (a decided post keeps its decision). */
export async function postedRequestsOf(guildId: string, personIds: readonly string[]): Promise<string[]> {
  if (personIds.length === 0) return [];
  const rows = await prisma.guildMember.findMany({
    where: { guildId: asUuid(guildId), personId: { in: personIds.map(asUuid) }, requestMessageId: { not: null }, decidedAt: null },
    orderBy: { requestedAt: "asc" },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** For joinPosts.ts: how many requests wait in the guild, for each post's "N waiting". */
export async function waitingInGuild(guildId: string): Promise<number> {
  return prisma.guildMember.count({ where: { guildId: asUuid(guildId), status: "PENDING", person: { forgottenAt: null } } });
}

/** For joinPosts.ts: the guild's waiting requests that have a post, so their counts redraw when another arrives or is decided. */
export async function postedWaitingIn(guildId: string): Promise<string[]> {
  const rows = await prisma.guildMember.findMany({
    where: { guildId: asUuid(guildId), status: "PENDING", requestMessageId: { not: null } },
    orderBy: { requestedAt: "asc" },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Pick their teams: the post of the approval a Freelancer's place came from, so it redraws with the teams picked since. */
export const LIMIT_ACTIONS = ["freelancer.teams"] as const;

/** For joinPosts.ts: the posted, approved request of these Freelancer places' people, if any. */
export async function postedApprovalsOf(guildId: string, guildFreelancerIds: readonly string[]): Promise<string[]> {
  if (guildFreelancerIds.length === 0) return [];
  const places = await prisma.guildFreelancer.findMany({ where: { id: { in: guildFreelancerIds.map(asUuid) }, guildId: asUuid(guildId) }, select: { personId: true } });
  if (places.length === 0) return [];
  const rows = await prisma.guildMember.findMany({
    where: { guildId: asUuid(guildId), personId: { in: places.map((p) => p.personId) }, requestMessageId: { not: null }, status: "APPROVED", decidedType: "FREE_LANCER" },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}
