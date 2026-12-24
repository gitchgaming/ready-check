import { AccessDenied, authorize, checkAccess, type AccessOptions, type MemberDirectory } from "./accessControl.js";
import { personIdsHolding } from "./guildRoles.js";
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

export type UnmapPreview = {
  /** The people who pass site.enter now and wouldn't once the mapping is gone. */
  losesAccess: string[];
  /** Whether that includes the person asking. */
  includesActor: boolean;
  /** Whether it's the guild's last guild leader role. */
  leavesNoLeaderRole: boolean;
};

/**
 * D5's unmap preview: a dry run of unmapping one of a guild's roles. Who
 * holds it and would no longer pass site.enter (keeping anyone with another
 * way in: another mapped role, another listed guild, owning a listed
 * server), whether that includes the person asking, and whether it was the
 * guild's last leader role. Changes nothing. Counts only people with a
 * Person row, never ghosts; empty for a role the guild doesn't map.
 */
export async function accessAfterUnmap(
  directory: MemberDirectory,
  guildId: string,
  roleId: string,
  options: { allowedServerIds: readonly string[]; actorPersonId: string },
): Promise<UnmapPreview> {
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, include: { roles: true } });
  const mapping = guild?.roles.find((r) => r.roleId === roleId);
  if (!guild || !mapping) return { losesAccess: [], includesActor: false, leavesNoLeaderRole: false };

  const holderIds = await personIdsHolding(directory, guild.serverId, roleId);
  const people = await prisma.person.findMany({ where: { id: { in: holderIds } }, select: { id: true, discordId: true } });
  const losesAccess: string[] = [];
  for (const person of people) {
    const actor = { kind: "person" as const, person };
    const passes = (extra: AccessOptions = {}) =>
      checkAccess(directory, actor, "site.enter", {}, { allowedServerIds: options.allowedServerIds, ...extra });
    if ((await passes()) && !(await passes({ withoutMapping: { guildId, roleId } }))) losesAccess.push(person.id);
  }
  const leaders = guild.roles.filter((r) => r.level === "GUILD_LEADER");
  return {
    losesAccess,
    includesActor: losesAccess.includes(options.actorPersonId),
    leavesNoLeaderRole: mapping.level === "GUILD_LEADER" && leaders.length === 1,
  };
}
