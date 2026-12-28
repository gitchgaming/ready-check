import type { Hono } from "hono";
import { checkAccess } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { actorFor, guardedRoute, signedIn, siteContext } from "./access.js";

export type HomeRole = { id: string; name: string | null };
export type HomeGuild = {
  id: string;
  name: string;
  serverName: string | null;
  leaderRoles: HomeRole[];
  officerRoles: HomeRole[];
  /** Whether this person can open the roster page for this guild (roster.view). */
  canViewRoster: boolean;
  /** E6.3: whether they can decide this guild's join requests (join.decide). */
  canDecide: boolean;
};

/**
 * GET /api/home (D4): the officer home page's read-only view of each guild's
 * setup the person may see (guild.viewSetup), in the listed servers only,
 * plus the listed servers they own that have no guild yet. Names come from
 * the member cache. It never lists people. Servers they own come first.
 */
export function homeRoutes(app: Hono): void {
  guardedRoute(app, "GET", "/api/home", async (c) => {
    const found = signedIn(c);
    const { directory, allowedServerIds } = siteContext(c);
    const actor = actorFor(found);
    const servers = [...new Set(allowedServerIds)].filter((id) => directory.ready(id));
    const owns = (serverId: string) => directory.ownerId(serverId) === found.discordId;
    servers.sort((a, b) => Number(owns(b)) - Number(owns(a)));

    const guilds: HomeGuild[] = [];
    const ownedServersWithoutGuild: { id: string; name: string | null }[] = [];
    for (const serverId of servers) {
      const rows = await prisma.guild.findMany({
        where: { serverId },
        include: { roles: true },
        orderBy: { name: "asc" },
      });
      if (rows.length === 0 && owns(serverId)) {
        ownedServersWithoutGuild.push({ id: serverId, name: directory.serverName(serverId) ?? null });
      }
      for (const guild of rows) {
        if (!(await checkAccess(directory, actor, "guild.viewSetup", { guildId: guild.id }))) continue;
        const roles = (level: "GUILD_LEADER" | "OFFICER") =>
          guild.roles
            .filter((r) => r.level === level)
            .map((r) => ({ id: r.roleId, name: directory.roleName(serverId, r.roleId) ?? null }));
        guilds.push({
          id: guild.id,
          name: guild.name,
          serverName: directory.serverName(serverId) ?? null,
          leaderRoles: roles("GUILD_LEADER"),
          officerRoles: roles("OFFICER"),
          // The roster routes' own check (E6.1).
          canViewRoster: await checkAccess(directory, actor, "roster.view", { guildId: guild.id }),
          canDecide: await checkAccess(directory, actor, "join.decide", { guildId: guild.id }),
        });
      }
    }
    return c.json({ guilds, ownedServersWithoutGuild });
  });
}
