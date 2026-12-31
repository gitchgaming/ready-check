import { featureOn } from "@ready-check/core/features.js";
import type { Hono } from "hono";
import { checkAccess, mappedLevels } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { comingNightsFor, type PageNight } from "@ready-check/core/schedulePage.js";
import { actorFor, guardedRoute, signedIn, siteContext, type SignedIn } from "./access.js";
import type { SiteDirectory } from "./directory.js";

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/** A setup problem Home's Needs you names, each with a step to fix it in. */
export type HomeWarning = "no_officer_channel" | "officer_channel_perms" | "join_post_hidden" | "join_post_perms" | "schedule_post_perms";

/**
 * Home's own view: the person's team (their first place, else for officers
 * the guild's first team), its next night, their own next four, and for
 * officers what needs them: counts, the oldest request's wait, and the
 * Trials due for review by their roster main's name (officers only).
 */
export type HomeToday = {
  guild: { id: string; name: string };
  team: { id: string; name: string } | null;
  timezone: string;
  onTeam: boolean;
  /** Their own rank badge beside the greeting: a mapped role's, else their place's type (owner, 2026-12-30: ranks wherever a name shows). */
  rank: "GUILD_LEADER" | "OFFICER" | "RAIDER" | "TRIAL" | null;
  next: PageNight | null;
  mine: PageNight[];
  needs: { waiting: number; oldestWaitingSince: Date | null; trialsDue: number; trialsDueNames: string[]; freelancersWithNoTeam: number; warnings: HomeWarning[] } | null;
};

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
  /** The team limit: limited Freelancers left with no live chosen team, who show on no roster (a count, never names); 0 without roster.view. */
  freelancersWithNoTeam: number;
  /** Whether the guild has a live team, so the warning says to pick their teams or to add a team first. */
  hasTeams: boolean;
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
    // Every guild whose roster and schedule they may read (roster.view), officers' or not, for those pages' guild picker: names only.
    const rosterGuilds: { id: string; name: string }[] = [];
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
        const canViewRoster = await checkAccess(directory, actor, "roster.view", { guildId: guild.id });
        if (canViewRoster) rosterGuilds.push({ id: guild.id, name: guild.name });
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
          canViewRoster,
          canDecide: await checkAccess(directory, actor, "join.decide", { guildId: guild.id }),
          freelancersWithNoTeam: 0,
          hasTeams: true,
        });
        const shown = guilds.at(-1)!;
        // Freelancers with no team to sign up for (decided later, or every chosen team removed), for those who can pick their teams.
        if (shown.canViewRoster && (await checkAccess(directory, actor, "freelancer.manage", { guildId: guild.id }))) {
          shown.freelancersWithNoTeam = await prisma.guildFreelancer.count({
            where: { guildId: guild.id, endedAt: null, limited: true, person: { forgottenAt: null }, teams: { none: { endedAt: null, team: { removedAt: null } } } },
          });
          shown.hasTeams = (await prisma.team.count({ where: { guildId: guild.id, removedAt: null } })) > 0;
        }
      }
    }
    const today = await homeToday(directory, found, servers);
    return c.json({ guilds, rosterGuilds, ownedServersWithoutGuild, today });
  });
}

function rankFor(lead: "GUILD_LEADER" | "OFFICER" | null | undefined, type: string | undefined): HomeToday["rank"] {
  if (type === "TRIAL") return "TRIAL";
  if (lead) return lead;
  return type === "RAIDER" ? "RAIDER" : null;
}

async function homeToday(directory: SiteDirectory, found: SignedIn, servers: string[]): Promise<HomeToday | null> {
  const actor = actorFor(found);
  const guilds = await prisma.guild.findMany({ where: { serverId: { in: servers } }, orderBy: { name: "asc" } });
  if (guilds.length === 0) return null;
  const place = await prisma.teamMember.findFirst({
    where: { personId: found.person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] }, team: { removedAt: null, guildId: { in: guilds.map((g) => g.id) } } },
    orderBy: { addedAt: "asc" },
    include: { team: true },
  });
  let guild = place ? guilds.find((g) => g.id === place.team.guildId)! : undefined;
  if (!guild) {
    for (const g of guilds) if (await checkAccess(directory, actor, "raid.view", { guildId: g.id })) {
      guild = g;
      break;
    }
  }
  // A Freelancer's: the first guild they're approved in with no place.
  if (!guild) {
    const member = await prisma.guildMember.findFirst({ where: { personId: found.person.id, status: "APPROVED", guildId: { in: guilds.map((g) => g.id) } }, orderBy: { requestedAt: "asc" }, select: { guildId: true } });
    guild = guilds.find((g) => g.id === member?.guildId);
  }
  if (!guild) return null;
  const team = place ? place.team : await prisma.team.findFirst({ where: { guildId: guild.id, removedAt: null }, orderBy: { createdAt: "asc" } });
  const now = new Date();
  const seen = team && (await checkAccess(directory, actor, "night.view", { teamId: team.id }));
  const nights = team && seen ? await comingNightsFor(found.person.id, team.id, guild.id, 4, now) : [];
  const officer = await checkAccess(directory, actor, "raid.view", { guildId: guild.id });
  let needs: HomeToday["needs"] = null;
  if (officer) {
    const decide = await checkAccess(directory, actor, "join.decide", { guildId: guild.id });
    const endOfToday = new Date(now.getTime() + 86_400_000);
    const channels = directory.listChannels(guild.serverId);
    const channel = (id: string | null) => (id ? channels.find((ch) => ch.id === id) : undefined);
    const lacks = (id: string | null) => {
      const ch = channel(id);
      return !ch || !ch.botCan.view || !ch.botCan.send || !ch.botCan.history;
    };
    const warnings: HomeWarning[] = [];
    if (!guild.alertsChannelId) warnings.push("no_officer_channel");
    else if (lacks(guild.alertsChannelId)) warnings.push("officer_channel_perms");
    if (guild.joinChannelId) {
      if (lacks(guild.joinChannelId)) warnings.push("join_post_perms");
      else if (!channel(guild.joinChannelId)!.everyoneCanView) warnings.push("join_post_hidden");
    }
    const posted = await prisma.team.findMany({ where: { guildId: guild.id, removedAt: null, channelId: { not: null } }, select: { channelId: true } });
    if (posted.some((t) => lacks(t.channelId))) warnings.push("schedule_post_perms");
    const due = await prisma.teamMember.findMany({
      where: { endedAt: null, type: "TRIAL", reviewBy: { lte: endOfToday }, team: { guildId: guild.id, removedAt: null }, person: { forgottenAt: null } },
      orderBy: [{ reviewBy: "asc" }, { id: "asc" }],
      select: { characters: { where: { endedAt: null, isMain: true }, select: { character: { select: { firstName: true, lastName: true } } } } },
    });
    const oldest = decide
      ? await prisma.guildMember.findFirst({ where: { guildId: guild.id, status: "PENDING" }, orderBy: { requestedAt: "asc" }, select: { requestedAt: true } })
      : null;
    needs = {
      waiting: decide ? await prisma.guildMember.count({ where: { guildId: guild.id, status: "PENDING" } }) : 0,
      oldestWaitingSince: oldest?.requestedAt ?? null,
      trialsDue: due.length,
      trialsDueNames: due.flatMap((t) => t.characters.slice(0, 1).map((c) => `${c.character.firstName} ${c.character.lastName}`)),
      freelancersWithNoTeam: featureOn("freelancers") && (await checkAccess(directory, actor, "freelancer.manage", { guildId: guild.id }))
        ? await prisma.guildFreelancer.count({
            where: { guildId: guild.id, endedAt: null, limited: true, person: { forgottenAt: null }, teams: { none: { endedAt: null, team: { removedAt: null } } } },
          })
        : 0,
      warnings,
    };
  }
  return {
    guild: { id: guild.id, name: guild.name },
    team: team ? { id: team.id, name: team.name } : null,
    timezone: guild.timezone,
    onTeam: place !== null,
    rank: rankFor((await mappedLevels(directory, guild.id))(found.discordId), place?.type),
    next: nights[0] ? { ...nights[0], mine: place ? nights[0].mine : null } : null,
    mine: place ? nights : [],
    needs,
  };
}
