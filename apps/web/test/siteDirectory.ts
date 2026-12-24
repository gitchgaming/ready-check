import { FakeDirectory } from "../../../packages/core/test/integration/access/directory.js";

/** The core fake member cache, plus the names the site shows (D4's SiteDirectory). */
export class FakeSiteDirectory extends FakeDirectory {
  private serverNames = new Map<string, string>();
  private roleNames = new Map<string, string>();

  nameServer(serverId: string, name: string): this {
    this.server(serverId);
    this.serverNames.set(serverId, name);
    return this;
  }

  nameRole(serverId: string, roleId: string, name: string): this {
    this.roleNames.set(`${serverId}/${roleId}`, name);
    return this;
  }

  serverName(serverId: string): string | undefined {
    return this.serverNames.get(serverId);
  }

  roleName(serverId: string, roleId: string): string | undefined {
    return this.roleNames.get(`${serverId}/${roleId}`);
  }
}
