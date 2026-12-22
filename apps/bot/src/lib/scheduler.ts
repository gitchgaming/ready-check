// The schedule's Discord side: the public schedule message, the personal
// /schedule view, and the sync that re-renders after generating raids. Raid
// generation and paging live in core's scheduler, re-exported here.
import { MessageFlags, type Client, type Guild } from "discord.js";
import type { RaidTeam } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { teamDisplayName } from "@ready-check/core/pickers.js";
import { fetchRosterMembers } from "@ready-check/core/roster.js";
import { instancesForWindow, nextOpenInstances, syncRaidInstances } from "@ready-check/core/scheduler.js";
import { userTimezone } from "@ready-check/core/userSettings.js";
import { MAX_SELECT_OPTIONS, buildCalendarMessage, buildPublicMessage, type Notice } from "./embeds.js";

export * from "@ready-check/core/scheduler.js";

/** Ensures enough future raid instances exist, closes out expired ones, and re-renders the team's message. */
export async function syncRaidTeam(client: Client, teamId: string): Promise<void> {
  if (await syncRaidInstances(teamId)) await renderTeamMessage(client, teamId);
}

/**
 * Builds one viewer's personal schedule: the paged window plus every open raid for
 * the select. `notice` goes on top.
 */
export async function personalCalendar(team: RaidTeam, guild: Guild, offset: number, viewerId: string, notice?: Notice) {
  const [{ instances, canEarlier, canLater }, openInstances, members, viewerZone] = await Promise.all([
    instancesForWindow(team.id, offset),
    nextOpenInstances(team.id, MAX_SELECT_OPTIONS),
    fetchRosterMembers(guild, team),
    userTimezone(viewerId),
  ]);
  return buildCalendarMessage(
    team,
    teamDisplayName(team, guild),
    instances,
    offset,
    { canEarlier, canLater },
    members,
    openInstances,
    viewerId,
    notice,
    viewerZone,
  );
}

/** Re-renders a team's single persistent, fixed-count public schedule message from current DB state. */
export async function renderTeamMessage(client: Client, teamId: string): Promise<void> {
  const team = await prisma.raidTeam.findUnique({ where: { id: teamId } });
  if (!team) return;

  // Next Up plus `displayCount` raids under Coming Up.
  const instances = await nextOpenInstances(team.id, team.displayCount + 1);
  const guild = await client.guilds.fetch(team.guildId).catch(() => null);
  if (!guild) return;
  const members = await fetchRosterMembers(guild, team);
  const content = buildPublicMessage(team, teamDisplayName(team, guild), instances, members);

  const channel = await client.channels.fetch(team.channelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !("send" in channel)) return;

  if (team.messageId) {
    const existing = await channel.messages.fetch(team.messageId).catch(() => null);
    // A message posted before the Components V2 layout can't be edited into it,
    // so it's replaced once with a fresh post.
    if (existing?.flags.has(MessageFlags.IsComponentsV2)) {
      await existing.edit(content);
      return;
    }
    await existing?.delete().catch(() => null);
  }

  const message = await channel.send(content);
  await prisma.raidTeam.update({ where: { id: team.id }, data: { messageId: message.id } });
}

export async function syncAllRaidTeams(client: Client): Promise<void> {
  const teams = await prisma.raidTeam.findMany({ select: { id: true } });
  for (const team of teams) {
    await syncRaidTeam(client, team.id).catch((err) => {
      console.error(`Failed to sync raid team ${team.id}:`, err);
    });
  }
}
