import { FakeDirectory } from "../../../packages/core/test/integration/access/directory.js";

/** The core fake member cache, plus the names the site shows (D4 and D5's SiteDirectory). */
export class FakeSiteDirectory extends FakeDirectory {
  private serverNames = new Map<string, string>();
  private roleNames = new Map<string, string>();
  private memberNames = new Map<string, string>();

  nameServer(serverId: string, name: string): this {
    this.server(serverId);
    this.serverNames.set(serverId, name);
    return this;
  }

  nameRole(serverId: string, roleId: string, name: string): this {
    this.roleNames.set(`${serverId}/${roleId}`, name);
    return this;
  }

  /** A member's display name in a server, for holders lists. */
  nameMember(serverId: string, discordId: string, name: string): this {
    this.memberNames.set(`${serverId}/${discordId}`, name);
    return this;
  }

  serverName(serverId: string): string | undefined {
    return this.serverNames.get(serverId);
  }

  roleName(serverId: string, roleId: string): string | undefined {
    return this.roleNames.get(`${serverId}/${roleId}`);
  }

  /** D5: the server's roles (those defined with defineRole), highest position first. */
  listRoles(serverId: string) {
    return this.definedRoles(serverId)
      .map(([id, facts]) => ({ id, name: this.roleName(serverId, id) ?? id, managed: facts.managed, everyone: facts.everyone, position: facts.position }))
      .sort((a, b) => b.position - a.position);
  }

  /** D5: a role's holders with their names. Like the bot's, it never lists ghosts. */
  holders(serverId: string, roleId: string) {
    return this.holderIds(serverId, roleId)
      .filter((discordId) => !discordId.startsWith("ghost:"))
      .map((discordId) => ({ discordId, displayName: this.memberNames.get(`${serverId}/${discordId}`) ?? discordId }));
  }
}
