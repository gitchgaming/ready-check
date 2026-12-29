import { ContainerBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, SlashCommandBuilder, TextDisplayBuilder, type ChatInputCommandInteraction } from "discord.js";
import { featureOn } from "@ready-check/core/features.js";

// /howitworks, rewritten for the Forever model: nights and their raids,
// call-outs, the schedule post, /schedule and /profile. Its lines follow the
// switches, so nothing it names is switched off (several teams, Freelancers,
// alts). Private, and pings nobody.

export const HOW_TEXT = {
  label: "-# **READY CHECK · HOW IT WORKS**",
  title: "## You're in unless you call out",
  intro:
    "Raiders and Trials on a team are in for every raid night. A night can hold more than one raid, such as Onyxia's Lair (40) and Barrow Deeps (10), and one call-out covers every raid that night. You can call out until the night starts, and come back in if plans change. Off-night raids are different: they're opt-in, you sign up for them, and they never count for attendance.",
  postLabel: "-# **ON THE SCHEDULE POST**",
  post: "**Status** calls you out of Next Up, or back in (or signs you up, when Next Up is an off-night raid). Only you see the answer, and its **Undo** switches it back. The post shows how many are in for each night and updates itself.",
  commandsLabel: "-# **COMMANDS** · only you see the replies",
  commands: [
    "`/attendance` your coming nights; add `night:` to call out of one, or come back in",
    "`/schedule` your team's nights; add `night:` to see who's in, by role and class, and who called out",
    "`/profile` your characters; fix a name or a spec",
    "`/timezone` show the times in pickers in your zone",
    "`/join` ask to join the guild",
    "`/howitworks` this guide",
  ],
  severalTeams: "On more than one team? Add `team:` to pick one.",
  freelancers: "Freelancers belong to the guild, not one team. Signing up for nights comes later.",
  alts: "Adding alts with `/profile` comes later.",
  times: "-# Times in messages already show in your own timezone. Pickers can't, so they use the one you set with `/timezone`, or else the guild's.",
  officers: "-# Officers plan raid nights and off-night raids, choose where Ready Check posts, decide join requests and fix someone's attendance on the website: `/site` links to it.",
} as const;

export const data = new SlashCommandBuilder().setName("howitworks").setDescription("Privately see how Ready Check works: raid nights, calling out, and every command");

export function howItWorks() {
  const extra: string[] = ([featureOn("multipleTeams") ? HOW_TEXT.severalTeams : null, featureOn("freelancers") ? HOW_TEXT.freelancers : null, featureOn("alts") ? HOW_TEXT.alts : null] as (string | null)[]).filter(
    (l): l is string => l !== null,
  );
  const text = (content: string) => new TextDisplayBuilder().setContent(content);
  const guide = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents(text(`${HOW_TEXT.label}\n${HOW_TEXT.title}\n${HOW_TEXT.intro}`))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      text(`${HOW_TEXT.postLabel}\n${HOW_TEXT.post}`),
      text(`${HOW_TEXT.commandsLabel}\n${HOW_TEXT.commands.join("\n")}${extra.length ? `\n${extra.join("\n")}` : ""}`),
      text(`${HOW_TEXT.times}\n${HOW_TEXT.officers}`),
    );
  return { flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, components: [guide], allowedMentions: { parse: [] as [] } };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.reply(howItWorks());
}
