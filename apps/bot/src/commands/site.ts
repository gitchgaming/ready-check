import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction, type Client } from "discord.js";
import { siteUrl } from "@ready-check/web/config.js";

// /site (D5): a private link to the website's front page, which checks
// access itself, so the command doesn't: raiders see that it isn't open yet,
// officers their home page. Registered everywhere, with no options.

export const SITE_REPLY = (link: string) =>
  `Ready Check: ${link}. For now only server owners, guild leaders and officers can get in.`;
export const SITE_UNAVAILABLE = "The website isn't set up here yet.";

export const data = new SlashCommandBuilder().setName("site").setDescription("Get the link to the Ready Check website");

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
  await interaction.reply({
    content: link ? SITE_REPLY(link) : SITE_UNAVAILABLE,
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
