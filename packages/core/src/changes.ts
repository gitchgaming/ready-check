// Live updates (phase 0c, D6). A change says only what moved, by id, never
// a name or any free text: the site's stream turns it into "refetch these
// guilds" for each page that may see them. One process holds the bot and
// the site, so this is an in-process hub; Postgres notifications arrive
// with a second replica or a service split.
import { outsideViewAs } from "./viewAsScope.js";

export type ChangeEvent =
  /** A record changed, from withAudit after its transaction commits. */
  | { kind: "record"; action: string; guildId?: string; targetIds: readonly string[] }
  /** Something in a Discord server changed (members, roles, names, its cache warming). */
  | { kind: "server"; serverId: string }
  /** One session ended (sign-out). */
  | { kind: "sessionEnded"; sessionId: string }
  /** Every session of a person ended (losing access). */
  | { kind: "sessionsEnded"; personId: string };

export type ChangeListener = (event: ChangeEvent) => unknown;

const listeners = new Set<ChangeListener>();

/** Listens to every change; returns a function that stops listening. */
export function onChange(listener: ChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How many listeners there are (tests check streams don't leak them). */
export function listenerCount(): number {
  return listeners.size;
}

/**
 * Tells every listener, after the caller has moved on: listeners run on the
 * next turn of the event loop, so a slow one never holds up a change, and
 * one that throws or rejects only logs, by error name.
 */
export function announce(event: ChangeEvent): void {
  if (listeners.size === 0) return;
  const frozen = Object.freeze({ ...event });
  // Listeners hear changes outside the View as scope of whoever made them.
  outsideViewAs(() => setImmediate(() => {
    for (const listener of [...listeners]) {
      try {
        const result = listener(frozen);
        if (result instanceof Promise) result.catch(logListenerError);
      } catch (err) {
        logListenerError(err);
      }
    }
  }));
}

function logListenerError(err: unknown) {
  // The name only (siteAccess's errorName, without importing it: that would be a cycle).
  const name = err instanceof Error ? err.name : typeof err;
  console.error(`A live-update listener failed: ${name}`);
}
