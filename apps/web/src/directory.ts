import type { MemberDirectory } from "@ready-check/core/accessControl.js";

/**
 * What the site knows about Discord (D4): core's member cache, plus the
 * names its pages show. The bot passes its cache-backed one to startSite;
 * the site alone (main.ts) has none, so every server reads as not ready and
 * everyone is refused.
 */
export interface SiteDirectory extends MemberDirectory {
  serverName(serverId: string): string | undefined;
  /** The server's own icon on Discord's CDN, when it has one (the wizard's server card); a directory without it shows the letter. */
  serverIcon?(serverId: string): string | undefined;
  roleName(serverId: string, roleId: string): string | undefined;
  /** D5: every role the server has, highest position first. */
  listRoles(serverId: string): SiteRole[];
  /** D5: a role's holders with their names in the server; never ghosts. */
  holders(serverId: string, roleId: string): SiteMember[];
  /** E4: the server's text channels, from the bot's channel cache, with what the bot may do there. */
  listChannels(serverId: string): SiteChannel[];
  /** Whether holders of a role can view a channel, from the role's own permissions and the channel's overwrites. */
  roleCanView(serverId: string, channelId: string, roleId: string): boolean;
  /** E6.3: a member's server display name and @username, from the cache (never stored); undefined for a ghost or someone not there. */
  memberName(serverId: string, discordId: string): { displayName: string; username: string } | undefined;
}

/** `color`: the role's colour as #rrggbb, or null when it has none. */
export type SiteRole = { id: string; name: string; managed: boolean; everyone: boolean; position: number; color?: string | null };
export type SiteMember = { discordId: string; displayName: string };
/** A text channel, and whether the bot can View, Send, Read Message History and Embed Links there, and @everyone can view it. */
export type SiteChannel = {
  id: string;
  name: string;
  position: number;
  /** `embed`: Embed Links, which only the lineup posts need (they're embeds); the schedule post works without it. */
  botCan: { view: boolean; send: boolean; history: boolean; embed: boolean };
  everyoneCanView: boolean;
  /** Its category's name, so a search tells apart channels named alike ("in RAIDING"); null when it has none. */
  category?: string | null;
};

/** A directory that knows no server: nothing is ever ready. */
export const EMPTY_DIRECTORY: SiteDirectory = {
  ready: () => false,
  isMember: () => false,
  roles: () => [],
  holderIds: () => [],
  ownerId: () => undefined,
  role: () => undefined,
  botTopPosition: () => 0,
  serverName: () => undefined,
  roleName: () => undefined,
  listRoles: () => [],
  holders: () => [],
  listChannels: () => [],
  roleCanView: () => false,
  memberName: () => undefined,
};
