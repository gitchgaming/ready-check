import { AsyncLocalStorage } from "node:async_hooks";

/**
 * View as (staging only): while a guild leader sees the site as a test
 * person, every check and audit row in that request runs inside this scope.
 * Access checks for the test person are kept to the one chosen guild, and
 * each audit row they write names the real person (AuditLog.actedForPersonId).
 * It has no imports, so accessControl.ts and audit.ts can both read it.
 */
export type ViewAsScope = { guildId: string; ghostPersonId: string; realPersonId: string };

const scope = new AsyncLocalStorage<ViewAsScope>();

/** Runs fn in the scope given, or in none: no scope already around it carries over. */
export function runViewingAs<T>(s: ViewAsScope | undefined, fn: () => T): T {
  return s ? scope.run(s, fn) : scope.exit(fn);
}

/** Runs fn outside any scope (work started by a request but not part of it, such as the live-update hub). */
export function outsideViewAs<T>(fn: () => T): T {
  return scope.exit(fn);
}

/** The scope this code runs in, if any. */
export function viewingAs(): ViewAsScope | undefined {
  return scope.getStore();
}
