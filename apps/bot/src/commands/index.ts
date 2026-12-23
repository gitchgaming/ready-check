import type { AutocompleteInteraction, ChatInputCommandInteraction, Client } from "discord.js";

export interface Command {
  data: { name: string; toJSON: () => unknown };
  execute: (interaction: ChatInputCommandInteraction, client: Client) => Promise<void>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>;
}

// Today's raid commands were removed in phase 0 of the Forever raiding rework;
// phase 2 rebuilds them on the new model. With none here, deploy-commands
// clears the list Discord shows.
export const commands: Command[] = [];
