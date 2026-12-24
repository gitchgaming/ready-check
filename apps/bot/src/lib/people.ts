import type { User } from "discord.js";
import { personForDiscordUser } from "@ready-check/core/sessions.js";
import type { Person } from "@ready-check/core/generated/prisma/client.js";

/**
 * The Person for a Discord user, created the first time they run a command
 * that saves something (C1); core's personForDiscordUser, which sign-in uses too.
 */
export function personFor(user: Pick<User, "id" | "username"> & { globalName?: string | null }): Promise<Person> {
  return personForDiscordUser(user);
}
