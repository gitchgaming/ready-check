import type { MemberDirectory } from "@ready-check/core/accessControl.js";

/**
 * What the site knows about Discord (D4): core's member cache, plus the
 * names its pages show. The bot passes its cache-backed one to startSite;
 * the site alone (main.ts) has none, so every server reads as not ready and
 * everyone is refused.
 */
export interface SiteDirectory extends MemberDirectory {
  serverName(serverId: string): string | undefined;
  roleName(serverId: string, roleId: string): string | undefined;
  /** D5: every role the server has, highest position first. */
  listRoles(serverId: string): SiteRole[];
  /** D5: a role's holders with their names in the server; never ghosts. */
  holders(serverId: string, roleId: string): SiteMember[];
}

export type SiteRole = { id: string; name: string; managed: boolean; everyone: boolean; position: number };
export type SiteMember = { discordId: string; displayName: string };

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
};
