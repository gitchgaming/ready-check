import { ChannelType, PermissionFlagsBits, type Client, type Guild } from "discord.js";
import type { MemberDirectory } from "@ready-check/core/accessControl.js";
import { announce } from "@ready-check/core/changes.js";
import { withGhosts } from "@ready-check/core/ghosts.js";
import type { SiteDirectory } from "@ready-check/web/directory.js";

/** Servers whose startup member fetch has finished. */
const cachedServers = new Set<string>();

/**
 * Fetches the full member list only when the cache is incomplete. Discord's member
 * events keep the cache current after that, so repeated full fetches are avoided.
 * Never fetch per request: it hits Discord's gateway rate limit.
 */
export async function ensureMembersCached(guild: Guild): Promise<void> {
  if (guild.members.cache.size < guild.memberCount) await guild.members.fetch();
}

/**
 * Called once a server's startup member fetch finishes; member events keep
 * it current after that. Announced, so pages that opened during the cold
 * start (and said "starting") refetch (D6).
 */
export function markMembersCached(serverId: string): void {
  if (cachedServers.has(serverId)) return;
  cachedServers.add(serverId);
  announce({ kind: "server", serverId });
}

/** Whether a server's startup member fetch has finished. */
export function membersCached(serverId: string): boolean {
  return cachedServers.has(serverId);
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
 * On staging, ghost test raiders are added as role-less members (withGhosts).
 */
export function memberDirectory(client: Client): MemberDirectory {
  return withGhosts(discordDirectory(client));
}

function discordDirectory(client: Client): MemberDirectory {
  const guild = (serverId: string) => {
    const g = client.guilds.cache.get(serverId);
    return g && g.available !== false ? g : undefined;
  };
  return {
    ready: (serverId) => cachedServers.has(serverId) && !!guild(serverId),
    isMember: (serverId, discordId) => guild(serverId)?.members.cache.has(discordId) ?? false,
    roles: (serverId, discordId) => [...(guild(serverId)?.members.cache.get(discordId)?.roles.cache.keys() ?? [])],
    holderIds: (serverId, roleId) => [...(guild(serverId)?.roles.cache.get(roleId)?.members.keys() ?? [])],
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

/**
 * The site's view of the member cache (D4): the same answers, plus server
 * and role names. Once the bot is logged in, a server it isn't in reads as
 * warm and empty, so a listed server the bot left refuses everyone instead
 * of saying "starting" forever (the boot warning names such a server).
 * An unavailable server (a Discord outage) is still in the cache, so it
 * reads as not ready, never as absent: an outage mustn't sign people out.
 */
export function siteDirectory(client: Client): SiteDirectory {
  const base = memberDirectory(client);
  const absent = (serverId: string) => client.isReady() && !client.guilds.cache.has(serverId);
  return {
    ...base,
    ready: (serverId) => absent(serverId) || base.ready(serverId),
    serverName: (serverId) => client.guilds.cache.get(serverId)?.name,
    serverIcon: (serverId) => client.guilds.cache.get(serverId)?.iconURL({ extension: "png", size: 128 }) ?? undefined,
    roleName: (serverId, roleId) => client.guilds.cache.get(serverId)?.roles.cache.get(roleId)?.name,
    listRoles: (serverId) => {
      const g = client.guilds.cache.get(serverId);
      if (!g) return [];
      return [...g.roles.cache.values()]
        .map((r) => ({ id: r.id, name: r.name, managed: r.managed, everyone: r.id === g.id, position: r.position, color: r.color ? r.hexColor : null }))
        .sort((a, b) => b.position - a.position);
    },
    // E6.3: a member's names, from the cache; a ghost is never in it.
    memberName: (serverId, discordId) => {
      const m = client.guilds.cache.get(serverId)?.members.cache.get(discordId);
      return m ? { displayName: m.displayName, username: m.user.username } : undefined;
    },
    // From the cache, like every read here; ghosts hold no roles in Discord.
    holders: (serverId, roleId) => {
      const g = client.guilds.cache.get(serverId);
      const ids = new Set(base.holderIds(serverId, roleId));
      return [...(g?.members.cache.values() ?? [])]
        .filter((m) => ids.has(m.id))
        .map((m) => ({ discordId: m.id, displayName: m.displayName }));
    },
    // E4: text and announcement channels, from the cache, with the bot's own permissions there.
    listChannels: (serverId) => {
      const g = client.guilds.cache.get(serverId);
      const me = g?.members.me;
      if (!g || !me) return [];
      return [...g.channels.cache.values()]
        .filter((c) => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
        .map((c) => {
          const bot = c.permissionsFor(me);
          const everyone = c.permissionsFor(g.roles.everyone);
          return {
            id: c.id,
            name: c.name,
            position: "rawPosition" in c ? c.rawPosition : 0,
            botCan: {
              view: bot?.has(PermissionFlagsBits.ViewChannel) ?? false,
              send: bot?.has(PermissionFlagsBits.SendMessages) ?? false,
              history: bot?.has(PermissionFlagsBits.ReadMessageHistory) ?? false,
              embed: bot?.has(PermissionFlagsBits.EmbedLinks) ?? false,
            },
            everyoneCanView: everyone?.has(PermissionFlagsBits.ViewChannel) ?? false,
            category: c.parent?.name ?? null,
          };
        })
        .sort((a, b) => a.position - b.position);
    },
    // Owner feedback, 2026-12-28: setup warns when a mapped role can't see the officer channel.
    // permissionsFor(role) takes in @everyone's and the role's overwrites, and Administrator.
    roleCanView: (serverId, channelId, roleId) => {
      const g = client.guilds.cache.get(serverId);
      const channel = g?.channels.cache.get(channelId);
      const role = g?.roles.cache.get(roleId);
      if (!channel || !role || !("permissionsFor" in channel)) return false;
      return channel.permissionsFor(role).has(PermissionFlagsBits.ViewChannel);
    },
  };
}
