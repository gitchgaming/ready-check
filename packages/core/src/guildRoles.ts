import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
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

/**
 * Maps a role for a guild at a level, or moves an existing mapping to that
 * level (which needs the right to map both levels). Audited as guild.mapRole.
 */
export async function mapGuildRole(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; roleId: string; level: GuildRoleLevel },
): Promise<GuildRole> {
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: input.guildId } });
  await authorize(directory, actor, actionFor(input.level), { guildId: guild.id });
  const existing = await prisma.guildRole.findUnique({
    where: { guildId_roleId: { guildId: guild.id, roleId: input.roleId } },
  });
  if (existing?.level === input.level) return existing;
  if (existing) await authorize(directory, actor, actionFor(existing.level), { guildId: guild.id });
  const refusal = mappingRefusal(directory, guild.serverId, input.roleId);
  if (refusal) throw new RoleNotMappable(refusal);

  return withAudit(
    actor,
    (row: GuildRole) => ({
      action: "guild.mapRole",
      guildId: guild.id,
      targetIds: [row.id],
      change: { roleId: input.roleId, before: existing?.level ?? null, after: input.level },
    }),
    (tx) =>
      existing
        ? tx.guildRole.update({ where: { id: existing.id }, data: { level: input.level } })
        : tx.guildRole.create({
            data: { guildId: guild.id, roleId: input.roleId, level: input.level, mappedById: actorPersonId(actor) },
          }),
  );
}

/** Unmaps a role; needs the right to map its level. Audited as guild.unmapRole. */
export async function unmapGuildRole(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; roleId: string },
): Promise<void> {
  const existing = await prisma.guildRole.findUnique({
    where: { guildId_roleId: { guildId: input.guildId, roleId: input.roleId } },
  });
  await authorize(directory, actor, actionFor(existing?.level ?? "GUILD_LEADER"), { guildId: input.guildId });
  if (!existing) return;
  await withAudit(
    actor,
    {
      action: "guild.unmapRole",
      guildId: input.guildId,
      targetIds: [existing.id],
      change: { roleId: input.roleId, before: existing.level, after: null },
    },
    (tx) => tx.guildRole.delete({ where: { id: existing.id } }),
  );
}
