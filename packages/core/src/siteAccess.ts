import { AccessDenied, authorize, type MemberDirectory } from "./accessControl.js";
import { prisma } from "./db.js";
import { deleteSessionsFor } from "./sessions.js";

/**
 * Ends the site sessions of each person the allowlist now refuses (D4).
 * Every request re-checks access anyway; this is the backstop for open
 * streams (D6) and for tidiness. While a listed server's cache isn't ready
 * nothing ends: a restart mustn't sign people out. Used by the bot's watcher
 * of Discord events and, from D5, after a role is unmapped. One person's
 * failure is logged (by id and error name, never a name or message, which
 * could quote their Discord id) and doesn't stop the rest.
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
    try {
      if (await stillAllowed(id, options)) continue;
      await end(id);
      ended.push(id);
    } catch (err) {
      console.error(`Ending site sessions for person ${id} failed: ${errorName(err)}`);
    }
  }
  return ended;
}

/** True when site.enter lets them in, or can't tell yet (a cold cache); false to end their sessions. */
async function stillAllowed(
  id: string,
  options: { directory: MemberDirectory; allowedServerIds: readonly string[] },
): Promise<boolean> {
  const person = await prisma.person.findUnique({ where: { id }, select: { id: true, discordId: true } });
  if (!person) return true;
  try {
    await authorize(options.directory, { kind: "person", person }, "site.enter", {}, {
      allowedServerIds: options.allowedServerIds,
    });
    return true;
  } catch (err) {
    if (!(err instanceof AccessDenied)) throw err;
    return err.rule === "cache-not-ready";
  }
}

/** An error's name and code, for a log that must not quote anyone's data. */
export function errorName(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? `${err.name} ${code}` : err.name;
}

/** Everyone who has a site session now: few, so a recheck of all of them is cheap. */
export async function peopleWithSessions(): Promise<string[]> {
  const rows = await prisma.session.findMany({ distinct: ["personId"], select: { personId: true } });
  return rows.map((r) => r.personId);
}
