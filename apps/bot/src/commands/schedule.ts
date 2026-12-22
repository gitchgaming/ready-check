import { SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction, type Client, MessageFlags } from "discord.js";
import { isOfficer } from "@ready-check/core/access.js";
import { asEphemeral } from "../lib/embeds.js";
import { respondFiltered, teamDisplayName, viewableTeams } from "@ready-check/core/pickers.js";
import { personalCalendar } from "../lib/scheduler.js";

export const data = new SlashCommandBuilder()
  .setName("schedule")
  .setDescription("Privately see your team's raids, past and future, and call out of any date.")
  .addStringOption((opt) =>
    opt
      .setName("team")
      .setDescription("Only needed if you're on more than one raid team")
      .setRequired(false)
      .setAutocomplete(true),
  );

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  if (!interaction.guild) return;
  const teams = await viewableTeams(interaction.guild, interaction.user.id, isOfficer(interaction));
  const choices = teams.map((t) => ({ name: teamDisplayName(t, interaction.guild), value: t.id }));
  await respondFiltered(interaction, choices, "You're not on any raid team");
}

export async function execute(interaction: ChatInputCommandInteraction, _client: Client): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({ content: "This command only works in a server.", flags: MessageFlags.Ephemeral });
    return;
  }

  const teams = await viewableTeams(interaction.guild, interaction.user.id, isOfficer(interaction));
  const teamId = interaction.options.getString("team");
  const team = teamId ? teams.find((t) => t.id === teamId) : teams[0];

  if (!team) {
    await interaction.reply({
      content: teamId ? "Couldn't find that team. Pick one from the suggestions." : "You're not on any raid team.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.reply(asEphemeral(await personalCalendar(team, interaction.guild, 0, interaction.user.id)));
}
