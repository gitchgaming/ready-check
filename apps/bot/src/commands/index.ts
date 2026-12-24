import type { AutocompleteInteraction, ChatInputCommandInteraction, Client } from "discord.js";
import { ghostsAllowed } from "@ready-check/core/ghosts.js";
import * as ghosts from "./ghosts.js";
import * as site from "./site.js";
import * as trial from "./trial.js";

export interface Command {
  data: { name: string; toJSON: () => unknown };
  execute: (interaction: ChatInputCommandInteraction, client: Client) => Promise<void>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>;
}

// Today's raid commands were removed in phase 0 of the Forever raiding rework;
// phase 2 rebuilds them on the new model. /site (D5) links to the website
// everywhere; /ghosts (C6) and /trial (the join screens' try-out, until E3
// builds /join) exist only on staging.
export function commandList(env: Record<string, string | undefined> = process.env): Command[] {
  return ghostsAllowed(env) ? [site, ghosts, trial] : [site];
}

export const commands: Command[] = commandList();
