import type { AutocompleteInteraction, ChatInputCommandInteraction, Client } from "discord.js";
import { ghostsAllowed } from "@ready-check/core/ghosts.js";
import * as ghosts from "./ghosts.js";
import * as site from "./site.js";

export interface Command {
  data: { name: string; toJSON: () => unknown };
  execute: (interaction: ChatInputCommandInteraction, client: Client) => Promise<void>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>;
}

// Today's raid commands were removed in phase 0 of the Forever raiding rework;
// phase 2 rebuilds them on the new model. /site (D5) links to the website
// everywhere; /ghosts exists only on staging (C6).
export function commandList(env: Record<string, string | undefined> = process.env): Command[] {
  return ghostsAllowed(env) ? [site, ghosts] : [site];
}

export const commands: Command[] = commandList();
