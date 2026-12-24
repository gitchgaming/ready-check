import type { User } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import type { Person } from "@ready-check/core/generated/prisma/client.js";

/**
 * The Person for a Discord user, created the first time they run a command
 * that saves something (C1). Only the id and display name are stored.
 */
export async function personFor(user: Pick<User, "id" | "username"> & { globalName?: string | null }): Promise<Person> {
  const displayName = user.globalName ?? user.username;
  return prisma.person.upsert({
    where: { discordId: user.id },
    create: { discordId: user.id, displayName },
    update: {},
  });
}
