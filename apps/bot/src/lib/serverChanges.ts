import type { EventEmitter } from "node:events";
import { announce } from "@ready-check/core/changes.js";

/**
 * The gateway events that change what the site shows about a server (D6):
 * who holds a role, a role's or a member's name, the server's own name or
 * owner, or a channel and who may view it. BOT_INTENTS must cover them all (a unit test checks).
 */
export const SERVER_CHANGE_EVENTS = [
  "guildMemberAdd",
  "guildMemberRemove",
  "guildMemberUpdate",
  "roleCreate",
  "roleUpdate",
  "roleDelete",
  "guildUpdate",
  "guildDelete",
  // A channel's permissions decide setup's warnings about the officer channel.
  "channelCreate",
  "channelUpdate",
  "channelDelete",
] as const;

type ServerOf = {
  id?: string;
  guild?: { id: string };
  displayName?: string;
  nickname?: string | null;
  roles?: { cache: { keys(): Iterable<string> } };
};

/**
 * Announces a server change for each of those events, only for a listed
 * server and only once its member cache is warm (`isWarm`): while it's
 * cold, pages say "starting" and a burst of startup events means nothing.
 * The warm-up itself is announced by markMembersCached. Returns a function
 * that stops it.
 */
export function announceServerChanges(
  client: EventEmitter,
  options: { allowedServerIds: readonly string[]; isWarm: (serverId: string) => boolean },
): () => void {
  const listed = new Set(options.allowedServerIds);
  const handler = (first: ServerOf, second?: ServerOf) => {
    // guildUpdate passes (before, after) guilds; the rest pass a member, role or guild.
    const subject = second ?? first;
    // A member update counts only when their roles or name changed (not an avatar, say).
    if (second?.roles && first.roles && sameMember(first, second)) return;
    const serverId = subject.guild?.id ?? subject.id;
    if (!serverId || !listed.has(serverId) || !options.isWarm(serverId)) return;
    announce({ kind: "server", serverId });
  };
  for (const event of SERVER_CHANGE_EVENTS) client.on(event, handler as (...args: unknown[]) => void);
  return () => {
    for (const event of SERVER_CHANGE_EVENTS) client.off(event, handler as (...args: unknown[]) => void);
  };
}

function sameMember(a: ServerOf, b: ServerOf): boolean {
  if (a.displayName !== b.displayName || a.nickname !== b.nickname) return false;
  const x = [...(a.roles?.cache.keys() ?? [])].sort();
  const y = [...(b.roles?.cache.keys() ?? [])].sort();
  return x.length === y.length && x.every((id, i) => id === y[i]);
}
