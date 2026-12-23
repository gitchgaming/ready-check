import { isGhostId } from "@ready-check/core/ghosts.js";

// Ghost test raiders (C6) have "ghost:<uuid>" ids, which aren't Discord ids.
// Everything the bot sends to Discord about a person goes through here, so a
// ghost is never mentioned, pinged, messaged, given a role or looked up.

/** How a view names a person: a mention for a real one, "👻 name" as plain text for a ghost. */
export function mentionFor(person: { discordId: string; displayName: string }): string {
  return isGhostId(person.discordId) ? `👻 ${person.displayName}` : `<@${person.discordId}>`;
}

/** The ids the bot may ping, DM, grant roles to or look up: everyone but ghosts. */
export function contactableIds(discordIds: Iterable<string>): string[] {
  return [...discordIds].filter((id) => !isGhostId(id));
}
