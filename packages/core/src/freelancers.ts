import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { lockPersonCharacters } from "./characters.js";
import { actorPersonId, audited, cleanReason, NotApprovedMember, NothingToChange } from "./teams.js";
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

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : NIL_UUID);

async function lockGuildShare(tx: Tx, guildId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${guildId}::uuid FOR SHARE`;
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
export async function startFreelancerInTx(tx: Tx, guildId: string, personId: string, by: string | null, now: Date): Promise<{ row: GuildFreelancer; started: boolean }> {
  const existing = await activeFreelancer(tx, guildId, personId);
  if (existing) return { row: existing, started: false };
  const row = await tx.guildFreelancer.create({ data: { guildId, personId, addedById: by, addedAt: now } });
  return { row, started: true };
}

/** With the person's lock held: ends their active guild place, if any. Returns its id. */
export async function endFreelancerInTx(tx: Tx, guildId: string, personId: string, by: string | null, reason: PlaceEndReason, now: Date): Promise<string | undefined> {
  const existing = await activeFreelancer(tx, guildId, personId);
  if (!existing) return undefined;
  await tx.guildFreelancer.update({ where: { id: existing.id }, data: { endedAt: now, endedById: by, endReason: reason } });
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
    await tx.guildFreelancer.update({ where: { id }, data: { endedAt: new Date(), endedById: by, endReason: "FREELANCER_ENDED" } });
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
    await lockPersonCharacters(tx, ended.personId);
    await checkApproved(tx, ended.guildId, ended.personId);
    const current = await activeFreelancer(tx, ended.guildId, ended.personId);
    if (current) throw new AlreadyFreelancer(current.id);
    const row = await tx.guildFreelancer.create({ data: { guildId: ended.guildId, personId: ended.personId, addedById: by } });
    return {
      result: row,
      entry: { action: "freelancer.restore", guildId: ended.guildId, subjectIds: [ended.personId], targetIds: [row.id, id] },
    };
  });
}
