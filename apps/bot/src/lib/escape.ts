import { escapeMarkdown } from "discord.js";

/**
 * One line someone typed (a note, a reason, a name), escaped so nothing in it
 * formats: besides escapeMarkdown's defaults, headings and lists; every `[`
 * and `]`, so no masked link forms (a `[Verify](https://…)` under the bot's
 * name is a phishing link; escapeMarkdown's maskedLink option escapes only
 * the first on a line); and a leading `-#`, which no option covers.
 */
export function escapeNote(line: string): string {
  const escaped = escapeMarkdown(line, { heading: true, bulletedList: true, numberedList: true });
  return escaped.replace(/[[\]]/g, "\\$&").replace(/^(\s*)-#/, "$1\\-#");
}

/** A name (guild, team, character, display name, username), escaped as a note line is. */
export const escapeName = (name: string): string => escapeNote(name.replace(/\n/g, " "));
