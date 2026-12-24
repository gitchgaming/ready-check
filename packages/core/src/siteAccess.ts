import { AccessDenied, authorize, type MemberDirectory } from "./accessControl.js";
import { prisma } from "./db.js";
import { deleteSessionsFor } from "./sessions.js";

/**
 * Ends the site sessions of each person the allowlist now refuses (D4).
 * Every request re-checks access anyway; this is the backstop for open
 * streams (D6) and for tidiness. While a listed server's cache isn't ready
 * nothing ends: a restart mustn't sign people out. Used by the bot's watcher
 * of Discord events and, from D5, after a role is unmapped.
 */
export async function endSessionsIfRefused(
  personIds: Iterable<string>,
  options: {
    directory: MemberDirectory;
    allowedServerIds: readonly string[];
    endSessions?: (personId: string) => Promise<unknown>;
  },
): Promise<string[]> {
  const end = options.endSessions ?? deleteSessionsFor;
  const ended: string[] = [];
  for (const id of new Set(personIds)) {
    const person = await prisma.person.findUnique({ where: { id }, select: { id: true, discordId: true } });
    if (!person) continue;
    try {
      await authorize(options.directory, { kind: "person", person }, "site.enter", {}, {
        allowedServerIds: options.allowedServerIds,
      });
      continue;
    } catch (err) {
      if (!(err instanceof AccessDenied)) throw err;
      if (err.rule === "cache-not-ready") continue;
    }
    await end(person.id);
    ended.push(person.id);
  }
  return ended;
}

/** Everyone who has a site session now: few, so a recheck of all of them is cheap. */
export async function peopleWithSessions(): Promise<string[]> {
  const rows = await prisma.session.findMany({ distinct: ["personId"], select: { personId: true } });
  return rows.map((r) => r.personId);
}
