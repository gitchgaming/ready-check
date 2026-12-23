import type { Client } from "discord.js";
import type { MemberDirectory } from "@ready-check/core/accessControl.js";

/**
 * Core's access checks read Discord through this: the member cache, warmed at
 * startup and kept current by member events. A server whose cache isn't
 * complete counts as not ready, so access fails closed until it is.
 */
export function memberDirectory(client: Client): MemberDirectory {
  const guild = (serverId: string) => {
    const g = client.guilds.cache.get(serverId);
    return g && g.available !== false ? g : undefined;
  };
  return {
    ready: (serverId) => {
      const g = guild(serverId);
      return !!g && g.members.cache.size >= g.memberCount;
    },
    isMember: (serverId, discordId) => guild(serverId)?.members.cache.has(discordId) ?? false,
    roles: (serverId, discordId) => [...(guild(serverId)?.members.cache.get(discordId)?.roles.cache.keys() ?? [])],
    ownerId: (serverId) => guild(serverId)?.ownerId,
  };
}
