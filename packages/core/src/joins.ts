import { prisma } from "./db.js";
import { authorize, guildStanding, type Actor, type MemberDirectory, type Standing } from "./accessControl.js";
import { withAudit, type Tx } from "./audit.js";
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
import type { Commitment, GuildMember } from "./generated/prisma/client.js";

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

export type TooManyScope = "attempts" | "person" | "guild";
export class TooManyRequests extends Error {
  constructor(readonly scope: TooManyScope) {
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

async function lockGuild(tx: Tx, guildId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Guild" WHERE "id" = ${guildId}::uuid FOR NO KEY UPDATE`;
  if (rows.length === 0) throw new GuildGone();
}

const actingPersonId = (actor: Actor): string =>
  actor.kind === "person" ? actor.person.id : actor.kind === "agent" ? actor.officer.id : NIL_UUID;

// ------------------------------------------------------------- reads

export interface JoinState {
  guild: { id: string; name: string };
  standing: Standing;
  cacheReady: boolean;
  /** When their pending request was sent. */
  requestedAt?: Date;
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
  const { standing, cacheReady } = await guildStanding(directory, actor, guild.id);
  const row = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: guild.id, personId } } });
  return {
    guild: { id: guild.id, name: guild.name },
    standing,
    cacheReady,
    requestedAt: row?.status === "PENDING" ? row.requestedAt : undefined,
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
  countAttempt(personId);

  const commitment = cleanCommitment(input.commitment);
  const note = cleanJoinNote(input.note);
  const character: PreparedCharacter | undefined = input.character ? prepareCharacter(input.character) : undefined;

  return withAudit(
    actor,
    (row: GuildMember & { newCharacter: boolean }) => ({
      action: "join.request",
      guildId: guild.id,
      subjectIds: [personId],
      targetIds: [row.id],
      change: { after: { status: "PENDING", commitment, hasNote: note !== undefined, newCharacter: row.newCharacter } },
    }),
    async (tx) => {
      await lockGuild(tx, guild.id);
      await lockPersonCharacters(tx, personId);
      const existing = await tx.guildMember.findUnique({ where: { guildId_personId: { guildId: guild.id, personId } } });
      if (existing?.status === "PENDING") throw new AlreadyPending();
      if (existing?.status === "APPROVED") throw new AlreadyMember();

      const since = new Date(Date.now() - DAY);
      const asked = await tx.auditLog.count({ where: { action: "join.request", subjectIds: { has: personId }, at: { gte: since } } });
      if (asked >= REQUESTS_PER_DAY) throw new TooManyRequests("person");
      const waiting = await tx.guildMember.count({ where: { guildId: guild.id, status: "PENDING" } });
      if (waiting >= PENDING_PER_GUILD) throw new TooManyRequests("guild");

      const live = await tx.character.count({ where: { personId, removedAt: null } });
      if (live === 0 && !character) throw new InvalidJoin("character-needed");
      if (live > 0 && character) throw new InvalidJoin("character-not-needed");

      const fresh = {
        status: "PENDING" as const,
        commitment,
        joinNote: note ?? null,
        requestedAt: new Date(),
        decidedById: null,
        decidedAt: null,
        leftAt: null,
        removedById: null,
        confirmedAsOfficerAt: null,
      };
      // The membership row first, so a new character claims its name here too.
      const row = existing
        ? await tx.guildMember.update({ where: { id: existing.id }, data: fresh })
        : await tx.guildMember.create({ data: { guildId: guild.id, personId, ...fresh } });
      if (character) await createCharacterInTx(tx, actor, personId, character);
      else await claimNamesInGuild(tx, personId, guild.id);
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
        data: { status: "WITHDRAWN", decidedAt: new Date(), decidedById: null },
      });
      await releaseNamesInGuild(tx, personId, guildId);
      return updated;
    },
  );
}

// ------------------------------------------------------------- the queue

export interface WaitingRequest {
  memberId: string;
  displayName: string;
  commitment: Commitment;
  requestedAt: Date;
  characters: { id: string; firstName: string; lastName: string; class: string; main: string | null; off: string | null }[];
}

/**
 * A guild's pending requests, newest first, for officers (join.decide): who,
 * their characters, Raider or Freelancer and when they asked. No Discord ids
 * and no note (E2's staging page shows it; E4 and E6 decide on them).
 */
export async function listJoinRequests(directory: MemberDirectory, actor: Actor, guildIdRaw: unknown): Promise<WaitingRequest[]> {
  const guildId = asUuid(guildIdRaw);
  await authorize(directory, actor, "join.decide", { guildId });
  const rows = await prisma.guildMember.findMany({
    where: { guildId, status: "PENDING" },
    orderBy: [{ requestedAt: "desc" }, { id: "asc" }],
    include: {
      person: {
        select: {
          displayName: true,
          characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } },
        },
      },
    },
  });
  return rows.map((r) => ({
    memberId: r.id,
    displayName: r.person.displayName,
    commitment: r.commitment,
    requestedAt: r.requestedAt,
    characters: r.person.characters.map((c) => ({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      class: c.class,
      main: c.specs.find((s) => s.slot === "MAIN")?.spec ?? null,
      off: c.specs.find((s) => s.slot === "OFF")?.spec ?? null,
    })),
  }));
}
