import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import { setTimezone } from "@ready-check/core/characters.js";
import { InvalidGuildInput } from "@ready-check/core/guilds.js";
import { zoneAbbrev, zoneGenericName } from "@ready-check/core/time.js";
import { personFor } from "../lib/people.js";
import { directoryOf } from "./join.js";

// Piece 6: /timezone, a person's own (profile.manageOwn). Every time in a
// message is a Discord timestamp, already in the viewer's own time; the
// zone is for what timestamps can't do: pickers' plain-text times
// (/attendance, /schedule). "guild" clears it, so pickers use guild time.

export const TZ_TEXT = {
  set: (generic: string, zone: string, abbrev: string) =>
    `Your timezone is now ${generic} (${zone}, ${abbrev} today). Pickers show times in it; times in messages already show your own device's time.`,
  cleared: "Pickers show times in each guild's own time again.",
  current: (zone: string | null) =>
    zone ? `Your timezone is ${zoneGenericName(zone)} (${zone}). Change it with /timezone zone:.` : "You haven't set a timezone, so pickers show each guild's own time. Set one with /timezone zone:.",
  bad: "That isn't a timezone I know. Pick one from the list.",
  guildTime: "Use each guild's own time",
  wentWrong: "Something went wrong handling that.",
} as const;

export const data = new SlashCommandBuilder()
  .setName("timezone")
  .setDescription("Set your timezone, for the times in pickers (privately)")
  .addStringOption((o) => o.setName("zone").setDescription("Start typing a city, like Chicago or London").setAutocomplete(true));

/** Zones people pick most, first when nothing is typed. */
const COMMON = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "Europe/London", "Europe/Berlin", "Australia/Sydney"];
const ZONES: string[] = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : COMMON;

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const typed = String(interaction.options.getFocused()).toLowerCase().replace(/\s+/g, "_");
  const zones = typed ? ZONES.filter((z) => z.toLowerCase().includes(typed)) : COMMON;
  const choices = zones.slice(0, 24).map((z) => ({ name: `${z.replace(/_/g, " ")} · ${zoneAbbrev(new Date(), z)}`, value: z }));
  await interaction.respond([...(typed ? [] : [{ name: TZ_TEXT.guildTime, value: "guild" }]), ...choices].slice(0, 25));
}

const privately = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] as [] } } as const;

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const person = await personFor(interaction.user);
  const zone = interaction.options.getString("zone");
  if (!zone) return void (await interaction.reply({ content: TZ_TEXT.current(person.timezone), ...privately }));
  try {
    const set = await setTimezone(directoryOf(interaction), { kind: "person", person }, { personId: person.id, timezone: zone === "guild" ? null : zone });
    await interaction.reply({ content: set ? TZ_TEXT.set(zoneGenericName(set), set, zoneAbbrev(new Date(), set)) : TZ_TEXT.cleared, ...privately });
  } catch (err) {
    const bad = err instanceof InvalidGuildInput;
    if (!bad && !(err instanceof AccessDenied)) console.error("/timezone:", err);
    await interaction.reply({ content: bad ? TZ_TEXT.bad : TZ_TEXT.wentWrong, ...privately });
  }
}
