import type { SiteChannel } from "../src/directory.js";
import { FakeDirectory } from "../../../packages/core/test/integration/access/directory.js";

/** The core fake member cache, plus the names the site shows (D4 and D5's SiteDirectory). */
export class FakeSiteDirectory extends FakeDirectory {
  private serverNames = new Map<string, string>();
  private roleNames = new Map<string, string>();
  private memberNames = new Map<string, string>();
  private usernames = new Map<string, string>();
  private channels = new Map<string, SiteChannel[]>();
  private roleColors = new Map<string, string>();

  /** A role's colour (#rrggbb); a role with none is drawn grey. */
  colorRole(serverId: string, roleId: string, color: string): this {
    this.roleColors.set(`${serverId}/${roleId}`, color);
    return this;
  }

  /** E4: a text channel in a server; by default the bot can do everything there and @everyone can't see it. */
  defineChannel(
    serverId: string,
    id: string,
    { name = id, view = true, send = true, history = true, embed = true, everyone = false }: { name?: string; view?: boolean; send?: boolean; history?: boolean; embed?: boolean; everyone?: boolean } = {},
  ): this {
    const list = this.channels.get(serverId) ?? [];
    this.channels.set(serverId, [...list.filter((c) => c.id !== id), { id, name, position: list.length, botCan: { view, send, history, embed }, everyoneCanView: everyone }]);
    return this;
  }

  listChannels(serverId: string): SiteChannel[] {
    return this.channels.get(serverId) ?? [];
  }

  private hiddenFrom = new Set<string>();

  /** A role whose holders can't view a channel. By default every role can view every channel. */
  hideChannelFrom(serverId: string, channelId: string, roleId: string): this {
    this.hiddenFrom.add(`${serverId}/${channelId}/${roleId}`);
    return this;
  }

  roleCanView(serverId: string, channelId: string, roleId: string): boolean {
    return this.listChannels(serverId).some((c) => c.id === channelId) && !this.hiddenFrom.has(`${serverId}/${channelId}/${roleId}`);
  }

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
  nameMember(serverId: string, discordId: string, name: string, username?: string): this {
    this.memberNames.set(`${serverId}/${discordId}`, name);
    if (username) this.usernames.set(`${serverId}/${discordId}`, username);
    return this;
  }

  /** E6.3: a named member's display name and @username (their name in lower case when no username was given). */
  memberName(serverId: string, discordId: string) {
    const displayName = this.memberNames.get(`${serverId}/${discordId}`);
    if (displayName === undefined || discordId.startsWith("ghost:") || !this.isMember(serverId, discordId)) return undefined;
    return { displayName, username: this.usernames.get(`${serverId}/${discordId}`) ?? displayName.toLowerCase().replace(/\s+/g, "") };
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
      .map(([id, facts]) => ({ id, name: this.roleName(serverId, id) ?? id, managed: facts.managed, everyone: facts.everyone, position: facts.position, color: this.roleColors.get(`${serverId}/${id}`) ?? null }))
      .sort((a, b) => b.position - a.position);
  }

  /** D5: a role's holders with their names. Like the bot's, it never lists ghosts. */
  holders(serverId: string, roleId: string) {
    return this.holderIds(serverId, roleId)
      .filter((discordId) => !discordId.startsWith("ghost:"))
      .map((discordId) => ({ discordId, displayName: this.memberNames.get(`${serverId}/${discordId}`) ?? discordId }));
  }
}
