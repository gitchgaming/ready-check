import type { MemberDirectory, RoleFacts } from "@ready-check/core/accessControl.js";

/**
 * A plain stand-in for the bot's member cache: per Discord server, whether
 * it's ready, its owner, and each member's role ids. Tests change it between
 * checks to stand for Discord events (a role taken away, an outage).
 */
export class FakeDirectory implements MemberDirectory {
  private servers = new Map<
    string,
    { ready: boolean; ownerId?: string; members: Map<string, Set<string>>; roles: Map<string, RoleFacts>; botTop: number }
  >();

  server(serverId: string) {
    let server = this.servers.get(serverId);
    if (!server) {
      server = { ready: true, members: new Map(), roles: new Map(), botTop: 100 };
      this.servers.set(serverId, server);
    }
    return server;
  }

  /** Puts someone in a server, with these role ids. */
  join(serverId: string, discordId: string, roles: string[] = []): this {
    this.server(serverId).members.set(discordId, new Set(roles));
    return this;
  }

  leave(serverId: string, discordId: string): this {
    this.server(serverId).members.delete(discordId);
    return this;
  }

  removeRole(serverId: string, discordId: string, roleId: string): this {
    this.server(serverId).members.get(discordId)?.delete(roleId);
    return this;
  }

  setOwner(serverId: string, discordId: string): this {
    this.server(serverId).ownerId = discordId;
    return this;
  }

  setReady(serverId: string, ready: boolean): this {
    this.server(serverId).ready = ready;
    return this;
  }

  /** Describes a role, for the role-mapping guard. Ordinary roles default to position 1. */
  defineRole(serverId: string, roleId: string, facts: Partial<RoleFacts> = {}): this {
    this.server(serverId).roles.set(roleId, { managed: false, everyone: false, position: 1, ...facts });
    return this;
  }

  setBotTop(serverId: string, position: number): this {
    this.server(serverId).botTop = position;
    return this;
  }

  role(serverId: string, roleId: string): RoleFacts | undefined {
    return this.servers.get(serverId)?.roles.get(roleId);
  }

  botTopPosition(serverId: string): number {
    return this.servers.get(serverId)?.botTop ?? 0;
  }

  ready(serverId: string): boolean {
    return this.servers.get(serverId)?.ready ?? false;
  }

  isMember(serverId: string, discordId: string): boolean {
    return this.servers.get(serverId)?.members.has(discordId) ?? false;
  }

  roles(serverId: string, discordId: string): string[] {
    return [...(this.servers.get(serverId)?.members.get(discordId) ?? [])];
  }

  /** Who holds a role (D5): Discord ids, from the cache, in join order. */
  holderIds(serverId: string, roleId: string): string[] {
    const members = this.servers.get(serverId)?.members ?? new Map<string, Set<string>>();
    return [...members].filter(([, roles]) => roles.has(roleId)).map(([discordId]) => discordId);
  }

  /** Every role defined for a server, with its facts. */
  definedRoles(serverId: string): [string, RoleFacts][] {
    return [...(this.servers.get(serverId)?.roles ?? new Map<string, RoleFacts>())];
  }

  ownerId(serverId: string): string | undefined {
    return this.servers.get(serverId)?.ownerId;
  }
}
