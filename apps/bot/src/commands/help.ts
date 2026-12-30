import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SlashCommandBuilder,
  TextDisplayBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { raidersOnSiteInServer } from "@ready-check/core/accessControl.js";
import { frontPage } from "./site.js";

// /help (the Discord bot page's cmd-help board): how Ready Check works in
// four lines, in the post's own words, and where each thing is. The
// schedule post's How it works button answers the same. Private, pings
// nobody; the schedule channel is a channel mention, which never notifies.

export const HELP_TEXT = {
  // The owner's cleanup (2026-12-30). Lineups come back when the bot posts them.
  title: "### How Ready Check works",
  nights: (where: string) => `**Raid nights:** Attendance is required for Raiders and Trials. Can't make it? Press **Call out** on the post in ${where}.`,
  ahead: "**Planning ahead:** Press **My attendance** or use `/attendance` to see your nights and call out of later ones.",
  offNights: "**Off-night raids:** These are optional and don't count toward attendance. Press **Sign up** to join one.",
  character: "**Your character:** Use `/character` to change your name or specs.",
  site: "-# Everything works right here in Discord, no sign-in needed.",
  theSchedule: "the schedule channel",
  openSite: "Open the site",
  privacy: "Privacy",
} as const;

export const data = new SlashCommandBuilder().setName("help").setDescription("How Ready Check works, and its commands");

/** The first schedule channel of this server's teams, as a mention (it never pings). */
async function scheduleChannel(serverId: string | null): Promise<string> {
  if (!serverId) return HELP_TEXT.theSchedule;
  const team = await prisma.team.findFirst({
    where: { removedAt: null, channelId: { not: null }, guild: { serverId } },
    orderBy: [{ guild: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
    select: { channelId: true },
  });
  return team?.channelId ? `<#${team.channelId}>` : HELP_TEXT.theSchedule;
}

export function helpReply(where: string, raiders: boolean, site = frontPage()) {
  const box = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent([HELP_TEXT.title, HELP_TEXT.nights(where), HELP_TEXT.ahead, HELP_TEXT.offNights, HELP_TEXT.character, HELP_TEXT.site].join("\n")),
    );
  if (site)
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        // Open the site only once raiders can sign in there (the coordinator, 2026-12-30); Privacy always.
        ...(raiders ? [new ButtonBuilder().setURL(site).setLabel(HELP_TEXT.openSite).setStyle(ButtonStyle.Link)] : []),
        new ButtonBuilder().setURL(`${site}privacy`).setLabel(HELP_TEXT.privacy).setStyle(ButtonStyle.Link),
      ),
    );
  return { flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, components: [box], allowedMentions: { parse: [] as [] } };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.reply(helpReply(await scheduleChannel(interaction.guildId), await raidersOnSiteInServer(interaction.guildId)));
}

/** The schedule post's How it works. */
export async function handleComponent(interaction: ButtonInteraction): Promise<void> {
  await interaction.reply(helpReply(await scheduleChannel(interaction.guildId), await raidersOnSiteInServer(interaction.guildId)));
}
