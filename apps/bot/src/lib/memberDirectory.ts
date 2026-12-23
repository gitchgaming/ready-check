import type { Client } from "discord.js";
import type { MemberDirectory } from "@ready-check/core/accessControl.js";

/** Servers whose startup member fetch has finished. */
const cachedServers = new Set<string>();

/** Called once a server's startup member fetch finishes; member events keep it current after that. */
export function markMembersCached(serverId: string): void {
  cachedServers.add(serverId);
}

/** For tests: forget which servers were fetched. */
export function resetMembersCached(): void {
  cachedServers.clear();
}

/**
 * Core's access checks read Discord through this: the member cache, warmed at
 * startup and kept current by member events. A server counts as ready only
 * once its startup fetch finished and while it's available, so access fails
 * closed until then. (Comparing the cache's size to memberCount isn't used:
 * on a big server the two can stay unequal and it would never open.)
 */
export function memberDirectory(client: Client): MemberDirectory {
  const guild = (serverId: string) => {
    const g = client.guilds.cache.get(serverId);
    return g && g.available !== false ? g : undefined;
  };
  return {
    ready: (serverId) => cachedServers.has(serverId) && !!guild(serverId),
    isMember: (serverId, discordId) => guild(serverId)?.members.cache.has(discordId) ?? false,
    roles: (serverId, discordId) => [...(guild(serverId)?.members.cache.get(discordId)?.roles.cache.keys() ?? [])],
    ownerId: (serverId) => guild(serverId)?.ownerId,
    role: (serverId, roleId) => {
      const g = guild(serverId);
      const role = g?.roles.cache.get(roleId);
      if (!g || !role) return undefined;
      return { managed: role.managed, everyone: role.id === g.id, position: role.position };
    },
    botTopPosition: (serverId) => guild(serverId)?.members.me?.roles.highest.position ?? 0,
  };
}
