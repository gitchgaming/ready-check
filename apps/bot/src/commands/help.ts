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
import { frontPage } from "./site.js";

// /help (the Discord bot page's cmd-help board): how Ready Check works in
// four lines, in the post's own words, and where each thing is. The
// schedule post's How it works button answers the same. Private, pings
// nobody; the schedule channel is a channel mention, which never notifies.

export const HELP_TEXT = {
  title: "### How Ready Check works",
  nights: (where: string) =>
    `**Raid nights:** you're in for every raid night unless you call out. Use Call out on the post in ${where}, or Future raids there (or /callout) to tick any later nights you'll miss.`,
  offNights: "**Off-night raids** are opt-in: Sign up on the post. They never count for attendance.",
  lineups: (where: string) => `**Lineups:** once officers publish a night, each raid's lineup is posted in ${where} until the night is over.`,
  character: "**Your character:** /character changes your specs or name.",
  site: "-# You never need to sign in. The website has the full schedule, lineups and roster if you want them.",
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

export function helpReply(where: string, site = frontPage()) {
  const box = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent([HELP_TEXT.title, HELP_TEXT.nights(where), HELP_TEXT.offNights, HELP_TEXT.lineups(where), HELP_TEXT.character, HELP_TEXT.site].join("\n")),
    );
  if (site)
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setURL(site).setLabel(HELP_TEXT.openSite).setStyle(ButtonStyle.Link),
        new ButtonBuilder().setURL(`${site}privacy`).setLabel(HELP_TEXT.privacy).setStyle(ButtonStyle.Link),
      ),
    );
  return { flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, components: [box], allowedMentions: { parse: [] as [] } };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.reply(helpReply(await scheduleChannel(interaction.guildId)));
}

/** The schedule post's How it works. */
export async function handleComponent(interaction: ButtonInteraction): Promise<void> {
  await interaction.reply(helpReply(await scheduleChannel(interaction.guildId)));
}
