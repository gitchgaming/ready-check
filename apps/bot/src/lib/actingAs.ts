import { ghostsAllowed } from "@ready-check/core/ghosts.js";

// Staging only (/ghosts be): which ghost each Discord user is acting as, so
// one account can try both sides of a workflow. Kept in memory on purpose: a
// deploy or restart puts everyone back to themselves, and nothing about it
// can reach production, where ghostsAllowed() is false and this map is
// never read.

const acting = new Map<string, string>();

/** From now on, `discordUserId`'s commands and buttons act as the ghost `ghostPersonId`. */
export function startActing(discordUserId: string, ghostPersonId: string): void {
  if (!ghostsAllowed()) return;
  acting.set(discordUserId, ghostPersonId);
}

/** Back to themselves. Returns whether they were acting as a ghost. */
export function stopActing(discordUserId: string): boolean {
  return acting.delete(discordUserId);
}

/** The ghost person id this user is acting as, if any (never outside staging). */
export function actingAs(discordUserId: string): string | undefined {
  return ghostsAllowed() ? acting.get(discordUserId) : undefined;
}
