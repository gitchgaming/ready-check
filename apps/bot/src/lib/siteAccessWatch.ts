import type { EventEmitter } from "node:events";
import type { MemberDirectory } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { isGhostId } from "@ready-check/core/ghosts.js";
import { endSessionsIfRefused, errorName, peopleWithSessions } from "@ready-check/core/siteAccess.js";

/** The gateway events the watcher listens to; BOT_INTENTS must cover them all. */
export const WATCHED_EVENTS = [
  "guildMemberRemove",
  "guildBanAdd",
  "guildMemberUpdate",
  "roleDelete",
  "guildUpdate",
  "guildDelete",
] as const;
type WatchedEvent = (typeof WATCHED_EVENTS)[number];

type Options = {
  directory: MemberDirectory;
  allowedServerIds: readonly string[];
  endSessions: (personId: string) => Promise<unknown>;
};

// The parts of discord.js's events this reads.
type MemberLike = { id?: string; user?: { id: string } | null; guild: { id: string }; roles?: { cache: Map<string, unknown> | { keys(): Iterable<string> } } };
type BanLike = { guild: { id: string }; user: { id: string } };
type GuildLike = { id: string; ownerId?: string };
type RoleLike = { id: string; guild: { id: string } };

/**
 * Ends someone's site sessions when Discord says they've lost access (D4):
 * they left a listed server, were banned from it, or their roles changed,
 * and the allowlist no longer lets them in. Also: a deleted role, a new
 * server owner, and the bot leaving a server. Only events from listed
 * servers count; ghosts and people Ready Check doesn't know are skipped.
 * Errors only log, never with a name. Returns a function that stops it.
 */
export function watchSiteAccess(client: EventEmitter, options: Options): () => void {
  const listed = new Set(options.allowedServerIds);
  const check = { directory: options.directory, allowedServerIds: options.allowedServerIds, endSessions: options.endSessions };

  const run = (what: string, work: () => Promise<unknown>) => {
    work().catch((err: unknown) => {
      // The error's name only: a database error's message can quote a Discord id.
      console.error(`Ending site sessions after ${what} failed: ${errorName(err)}`);
    });
  };
  const personFor = async (discordId: string | undefined) => {
    if (!discordId || isGhostId(discordId)) return undefined;
    return (await prisma.person.findUnique({ where: { discordId }, select: { id: true } }))?.id;
  };
  const recheck = async (discordId: string | undefined) => {
    const id = await personFor(discordId);
    if (id) await endSessionsIfRefused([id], check);
  };
  const recheckEveryone = async () => endSessionsIfRefused(await peopleWithSessions(), check);

  const handlers: Record<WatchedEvent, (...args: never[]) => void> = {
    guildMemberRemove: (member: MemberLike) => {
      if (!listed.has(member.guild.id)) return;
      run("a member left", () => recheck(member.user?.id ?? member.id));
    },
    // A ban ends sessions outright: the cache may still hold the member and
    // their roles for a moment, and a ban is never something to wait out.
    // Someone who still qualifies through another listed server just signs
    // in again.
    guildBanAdd: (ban: BanLike) => {
      if (!listed.has(ban.guild.id)) return;
      run("a ban", async () => {
        const id = await personFor(ban.user.id);
        if (id) await options.endSessions(id);
      });
    },
    guildMemberUpdate: (before: MemberLike, after: MemberLike) => {
      if (!listed.has(after.guild.id) || sameRoles(before, after)) return;
      run("a role change", () => recheck(after.user?.id ?? after.id));
    },
    roleDelete: (role: RoleLike) => {
      if (!listed.has(role.guild.id)) return;
      run("a deleted role", recheckEveryone);
    },
    guildUpdate: (before: GuildLike, after: GuildLike) => {
      if (!listed.has(after.id) || before.ownerId === after.ownerId) return;
      run("a new server owner", () => recheck(before.ownerId));
    },
    // discord.js v14 sends guildUnavailable, not guildDelete, during a
    // Discord outage, so this means the bot really left (or was removed).
    // Never treat an unavailable server as gone: that would sign everyone
    // out during an outage.
    guildDelete: (guild: GuildLike) => {
      if (!listed.has(guild.id)) return;
      run("leaving a server", recheckEveryone);
    },
  };
  for (const [event, handler] of Object.entries(handlers)) client.on(event, handler as (...args: unknown[]) => void);
  return () => {
    for (const [event, handler] of Object.entries(handlers)) client.off(event, handler as (...args: unknown[]) => void);
  };
}

function roleIds(member: MemberLike): string[] {
  const cache = member.roles?.cache;
  return cache ? [...cache.keys()].sort() : [];
}

function sameRoles(a: MemberLike, b: MemberLike): boolean {
  const x = roleIds(a);
  const y = roleIds(b);
  return x.length === y.length && x.every((id, i) => id === y[i]);
}
