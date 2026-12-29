import type { AutocompleteInteraction, ChatInputCommandInteraction, Client } from "discord.js";
import { ghostsAllowed } from "@ready-check/core/ghosts.js";
import * as attendance from "./attendance.js";
import * as ghosts from "./ghosts.js";
import * as howitworks from "./howitworks.js";
import * as join from "./join.js";
import * as raidlead from "./raidlead.js";
import * as profile from "./profile.js";
import * as roster from "./roster.js";
import * as schedule from "./schedule.js";
import * as timezone from "./timezone.js";
import * as site from "./site.js";

export interface Command {
  data: { name: string; toJSON: () => unknown };
  execute: (interaction: ChatInputCommandInteraction, client: Client) => Promise<void>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>;
}

// Today's raid commands were removed in phase 0 of the Forever raiding rework;
// phase 2 rebuilds them on the new model. /site (D5) links to the website,
// /join (E3) asks to join a guild, /raidlead holds the officers'
// commands, /roster (E6.2) shows a team's roster and /attendance (piece 6)
// is a raider's call-outs, everywhere; /ghosts (C6) exists only on staging.
export function commandList(env: Record<string, string | undefined> = process.env): Command[] {
  const everywhere: Command[] = [site, join, raidlead, roster, attendance, schedule, timezone, profile, howitworks];
  return ghostsAllowed(env) ? [...everywhere, ghosts] : everywhere;
}

export const commands: Command[] = commandList();
