import type { AutocompleteInteraction, ChatInputCommandInteraction, Client } from "discord.js";
import { ghostsAllowed } from "@ready-check/core/ghosts.js";
import * as callout from "./callout.js";
import * as character from "./character.js";
import * as ghosts from "./ghosts.js";
import * as help from "./help.js";
import * as join from "./join.js";
import * as results from "./results.js";
import * as site from "./site.js";

export interface Command {
  data: { name: string; toJSON: () => unknown };
  execute: (interaction: ChatInputCommandInteraction, client: Client) => Promise<void>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>;
}

// The commands: the raiders' /join, /attendance, /character, /site and /help
// (the Discord bot page of the canvas), and officers' one, /results; the rest
// of their work is on the website. /ghosts exists only on staging.
export function commandList(env: Record<string, string | undefined> = process.env): Command[] {
  const everywhere: Command[] = [join, callout, character, site, help, results];
  return ghostsAllowed(env) ? [...everywhere, ghosts] : everywhere;
}

export const commands: Command[] = commandList();
