import type { MemberDirectory } from "@ready-check/core/accessControl.js";

/**
 * A plain stand-in for the bot's member cache: per Discord server, whether
 * it's ready, its owner, and each member's role ids. Tests change it between
 * checks to stand for Discord events (a role taken away, an outage).
 */
export class FakeDirectory implements MemberDirectory {
  private servers = new Map<string, { ready: boolean; ownerId?: string; members: Map<string, Set<string>> }>();

  server(serverId: string) {
    let server = this.servers.get(serverId);
    if (!server) {
      server = { ready: true, members: new Map() };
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

  ready(serverId: string): boolean {
    return this.servers.get(serverId)?.ready ?? false;
  }

  isMember(serverId: string, discordId: string): boolean {
    return this.servers.get(serverId)?.members.has(discordId) ?? false;
  }

  roles(serverId: string, discordId: string): string[] {
    return [...(this.servers.get(serverId)?.members.get(discordId) ?? [])];
  }

  ownerId(serverId: string): string | undefined {
    return this.servers.get(serverId)?.ownerId;
  }
}
