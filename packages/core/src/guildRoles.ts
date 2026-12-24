import { prisma } from "./db.js";
import { AccessDenied, authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit } from "./audit.js";
import type { GuildRole, GuildRoleLevel } from "./generated/prisma/client.js";

// Mapping a Discord role as guild leader or officer (C3), the first audited
// change. Who may: C2's guild.mapLeaderRole and guild.mapOfficerRole. What
// may be mapped: never @everyone (everyone holds it) or a bot-managed role
// (an integration's, held by bots). A role's position doesn't matter here,
// since the bot only reads these roles (decided 2026-12-23); it matters only
// for the role the bot hands to approved members, which must sit below the
// bot's own (directory.botTopPosition).

export type NotMappableReason = "everyone" | "managed" | "missing";

export class RoleNotMappable extends Error {
  constructor(readonly reason: NotMappableReason) {
    super(`This role can't be mapped (${reason}).`);
    this.name = "RoleNotMappable";
  }
}

const actionFor = (level: GuildRoleLevel) => (level === "GUILD_LEADER" ? "guild.mapLeaderRole" : "guild.mapOfficerRole");

function actorPersonId(actor: Actor): string {
  if (actor.kind === "person") return actor.person.id;
  if (actor.kind === "agent") return actor.officer.id;
  throw new Error("The system doesn't map roles.");
}

/** Why a role can't be mapped, or undefined when it can. */
export function mappingRefusal(directory: MemberDirectory, serverId: string, roleId: string): NotMappableReason | undefined {
  const role = directory.role(serverId, roleId);
  if (!role) return "missing";
  if (role.everyone) return "everyone";
  if (role.managed) return "managed";
  return undefined;
}

/** Another change to this role's mapping won a race; the page reloads and shows it. */
export class MappingConflict extends Error {
  constructor() {
    super("This role's mapping changed at the same time.");
    this.name = "MappingConflict";
  }
}

const isUniqueViolation = (err: unknown) => (err as { code?: unknown })?.code === "P2002";

/** The person ids of a role's holders in a server: people we know, never ghosts. */
export async function personIdsHolding(directory: MemberDirectory, serverId: string, roleId: string): Promise<string[]> {
  const discordIds = directory.holderIds(serverId, roleId);
  if (discordIds.length === 0) return [];
  // isTest leaves out ghosts (person_test_id), whose ids no real person shares.
  const people = await prisma.person.findMany({
    where: { discordId: { in: [...discordIds] }, isTest: false },
    select: { id: true },
  });
  return people.map((p) => p.id);
}

/**
 * Maps a role for a guild at a level, or moves an existing mapping to that
 * level (which needs the right to map both levels). Audited as guild.mapRole.
 * Mapping a role again at its level changes nothing and writes no audit row.
 * When two changes race, the one that loses either gets the winner's row
 * (the same level) or MappingConflict (another level); nothing is overwritten.
 */
export async function mapGuildRole(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; roleId: string; level: GuildRoleLevel },
): Promise<GuildRole> {
  await authorize(directory, actor, actionFor(input.level), { guildId: input.guildId });
  const guild = await prisma.guild.findUnique({ where: { id: input.guildId } });
  if (!guild) throw new AccessDenied(actionFor(input.level), "guild-missing");
  const key = { guildId_roleId: { guildId: guild.id, roleId: input.roleId } };
  const existing = await prisma.guildRole.findUnique({ where: key });
  if (existing?.level === input.level) return existing;
  if (existing) await authorize(directory, actor, actionFor(existing.level), { guildId: guild.id });
  const refusal = mappingRefusal(directory, guild.serverId, input.roleId);
  if (refusal) throw new RoleNotMappable(refusal);

  try {
    return await withAudit(
      actor,
      (row: GuildRole) => ({
        action: "guild.mapRole",
        guildId: guild.id,
        targetIds: [row.id],
        change: { roleId: input.roleId, before: existing?.level ?? null, after: input.level },
      }),
      async (tx) => {
        if (!existing) {
          return tx.guildRole.create({
            data: { guildId: guild.id, roleId: input.roleId, level: input.level, mappedById: actorPersonId(actor) },
          });
        }
        // Only if nobody changed it since we read it.
        const moved = await tx.guildRole.updateMany({
          where: { id: existing.id, level: existing.level },
          data: { level: input.level },
        });
        if (moved.count === 0) throw new MappingConflict();
        return tx.guildRole.findUniqueOrThrow({ where: { id: existing.id } });
      },
    );
  } catch (err) {
    if (!isUniqueViolation(err) && !(err instanceof MappingConflict)) throw err;
    const winner = await prisma.guildRole.findUnique({ where: key });
    if (winner?.level === input.level) return winner;
    throw new MappingConflict();
  }
}

/**
 * Unmaps a role at a level; needs the right to map that level, whether or
 * not anything is mapped there. A role mapped at the other level, or not at
 * all, is left alone. Audited as guild.unmapRole. Resolves to the person ids
 * of the role's holders (never ghosts), whose sessions the caller rechecks;
 * empty when nothing changed.
 */
export async function unmapGuildRole(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; roleId: string; level: GuildRoleLevel },
): Promise<string[]> {
  await authorize(directory, actor, actionFor(input.level), { guildId: input.guildId });
  const guild = await prisma.guild.findUnique({ where: { id: input.guildId } });
  if (!guild) throw new AccessDenied(actionFor(input.level), "guild-missing");
  const existing = await prisma.guildRole.findUnique({
    where: { guildId_roleId: { guildId: guild.id, roleId: input.roleId } },
  });
  if (!existing || existing.level !== input.level) return [];
  const holders = await personIdsHolding(directory, guild.serverId, input.roleId);
  const removed = await withAudit(
    actor,
    {
      action: "guild.unmapRole",
      guildId: guild.id,
      targetIds: [existing.id],
      change: { roleId: input.roleId, before: existing.level, after: null },
    },
    async (tx) => {
      const gone = await tx.guildRole.deleteMany({ where: { id: existing.id, level: existing.level } });
      // Someone else unmapped or moved it first: roll back, audit nothing.
      if (gone.count === 0) throw new MappingConflict();
      return true;
    },
  ).catch((err: unknown) => {
    if (err instanceof MappingConflict) return false;
    throw err;
  });
  return removed ? holders : [];
}
