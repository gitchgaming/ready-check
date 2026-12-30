import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SlashCommandBuilder,
  TextDisplayBuilder,
  type ChatInputCommandInteraction,
  type Client,
} from "discord.js";
import { siteUrl } from "@ready-check/web/config.js";
import { raidersOnSiteInServer } from "@ready-check/core/accessControl.js";

// /site (D5, the cmd-help board): a private link to the website's front
// page, which checks access itself, so the command doesn't. Registered
// everywhere, with no options.

export const SITE_TEXT = {
  what: "Ready Check's website has the full schedule, every lineup and the roster. Officers manage the guild there.",
  open: "Open Ready Check",
  signIn: "-# You sign in with Discord. Ready Check only learns your Discord name.",
  /** While raiders can't sign in (the raidersOnSite switch off), so they aren't sent to a page that turns them away (QA). */
  officersOnly: "Ready Check's website is for officers for now. Raiders do everything here in Discord: `/attendance`, `/character` and the schedule post.",
} as const;
export const SITE_UNAVAILABLE = "The website isn't set up here yet.";

export const data = new SlashCommandBuilder().setName("site").setDescription("A private link to the Ready Check website");

/** The front page's address, or undefined while SITE_URL is unset or isn't a valid origin. */
export function frontPage(): string | undefined {
  try {
    const url = siteUrl();
    return url ? `${url.origin}/` : undefined;
  } catch {
    return undefined;
  }
}

export async function execute(interaction: ChatInputCommandInteraction, _client?: Client): Promise<void> {
  const link = frontPage();
  if (!link) return void (await interaction.reply({ content: SITE_UNAVAILABLE, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }));
  const box = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent((await raidersOnSiteInServer(interaction.guildId)) ? SITE_TEXT.what : SITE_TEXT.officersOnly))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setURL(link).setLabel(SITE_TEXT.open).setStyle(ButtonStyle.Link)))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(SITE_TEXT.signIn));
  await interaction.reply({ components: [box], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}
