import { DateTime } from "luxon";
import type { AutocompleteInteraction, ChatInputCommandInteraction } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { featureOn } from "@ready-check/core/features.js";
import { zoneAbbrev } from "@ready-check/core/time.js";

// This server's teams for the raiders' commands (/schedule), and a night's
// label in pickers (plain text, so in guild time with its zone).

export interface ServerTeam {
  id: string;
  name: string;
  guildId: string;
  timezone: string;
}

/** This server's live teams, oldest guild and team first. */
export async function serverTeams(serverId: string | null): Promise<ServerTeam[]> {
  if (!serverId) return [];
  const teams = await prisma.team.findMany({
    where: { removedAt: null, guild: { serverId } },
    orderBy: [{ guild: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
    include: { guild: { select: { timezone: true } } },
  });
  return teams.map((t) => ({ id: t.id, name: t.name, guildId: t.guildId, timezone: t.guild.timezone }));
}

/** The team a command is about: the picked one, or the server's one team. Several and none picked: the oldest (only before the switch). */
export async function pickTeam(interaction: ChatInputCommandInteraction | AutocompleteInteraction): Promise<ServerTeam | "none" | "pick"> {
  const teams = await serverTeams(interaction.guildId);
  if (teams.length === 0) return "none";
  const picked = featureOn("multipleTeams") ? (interaction.options.get("team")?.value as string | undefined) : undefined;
  if (picked) return teams.find((t) => t.id === picked) ?? "pick";
  if (teams.length === 1 || !featureOn("multipleTeams")) return teams[0]!;
  return "pick";
}

export const nightLabel = (at: Date, tz: string) => `${DateTime.fromJSDate(at).setZone(tz).setLocale("en-US").toFormat("ccc, LLL d · h:mm a")} ${zoneAbbrev(at, tz)}`;
