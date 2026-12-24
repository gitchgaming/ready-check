import { MessageFlags, type Client, type Interaction } from "discord.js";
import { commands, type Command } from "../commands/index.js";
import { ghostsAllowed } from "@ready-check/core/ghosts.js";
import * as trial from "../commands/trial.js";

const defaultCommandsByName = new Map(commands.map((c) => [c.data.name, c]));

/**
 * The reply to a button or select on a message the old views posted (the
 * schedule post, a private view still open). Those views were removed in
 * phase 0 of the Forever raiding rework, and their posts stay in channels.
 */
export const RETIRED_VIEW_REPLY =
  "This view was retired while Ready Check is being rebuilt. Its buttons no longer do anything.";

/** Sends each interaction to its slash command, by command name; any component gets the retired reply (but /trial's, on staging). */
export async function routeInteraction(
  interaction: Interaction,
  client: Client,
  commandsByName: ReadonlyMap<string, Command> = defaultCommandsByName,
): Promise<void> {
  try {
    if (interaction.isChatInputCommand()) {
      const command = commandsByName.get(interaction.commandName);
      if (!command) return;
      await command.execute(interaction, client);
      return;
    }

    if (interaction.isAutocomplete()) {
      const command = commandsByName.get(interaction.commandName);
      if (!command?.autocomplete) return;
      await command.autocomplete(interaction);
      return;
    }

    // The join screens' try-out (staging only, until E3): its own buttons, selects and forms.
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && interaction.customId.startsWith(trial.PREFIX)) {
      if (ghostsAllowed()) {
        await trial.handleComponent(interaction);
        return;
      }
      if (interaction.isModalSubmit()) {
        await interaction.reply({ content: RETIRED_VIEW_REPLY, flags: MessageFlags.Ephemeral });
        return;
      }
    }

    if (interaction.isMessageComponent()) {
      await interaction.reply({ content: RETIRED_VIEW_REPLY, flags: MessageFlags.Ephemeral });
      return;
    }
  } catch (err) {
    console.error("Error handling interaction:", err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: "Something went wrong handling that.", flags: MessageFlags.Ephemeral }).catch(() => null);
    }
  }
}
