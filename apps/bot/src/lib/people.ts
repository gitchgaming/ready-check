import { escapeName } from "./escape.js";
import { type User } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { personForDiscordUser } from "@ready-check/core/sessions.js";
import type { Person } from "@ready-check/core/generated/prisma/client.js";
import { actingAs, stopActing } from "./actingAs.js";

type DiscordUser = Pick<User, "id" | "username"> & { globalName?: string | null };

/**
 * The Person for a Discord user, created the first time they run a command
 * that saves something (C1); core's personForDiscordUser, which sign-in uses too.
 * On staging, someone acting as a ghost (/ghosts be) gets the ghost instead;
 * a ghost that's gone puts them back to themselves.
 */
export async function personFor(user: DiscordUser): Promise<Person> {
  const ghostId = actingAs(user.id);
  if (ghostId) {
    const ghost = await prisma.person.findFirst({ where: { id: ghostId, isTest: true, forgottenAt: null } });
    if (ghost) return ghost;
    stopActing(user.id);
  }
  return personForDiscordUser(user);
}

/** The user's own Person, even while acting as a ghost (for /ghosts itself). */
export function realPersonFor(user: DiscordUser): Promise<Person> {
  return personForDiscordUser(user);
}

/**
 * While a user acts as a ghost, the line every private reply ends with, so
 * nobody forgets who they are: "👻 Acting as Thalion Frostward · /ghosts
 * be-me to be yourself". Undefined when they're themselves.
 */
export async function actingFooter(user: DiscordUser): Promise<string | undefined> {
  if (!actingAs(user.id)) return undefined;
  const ghost = await personFor(user);
  if (!ghost.isTest) return undefined;
  const main = await prisma.character.findFirst({
    where: { personId: ghost.id, removedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { firstName: true, lastName: true },
  });
  const name = main ? `${main.firstName} ${main.lastName}` : ghost.displayName;
  return `-# 👻 Acting as ${escapeName(name)} · \`/ghosts be-me\` to be yourself`;
}
