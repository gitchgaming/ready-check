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

export function runViewingAs<T>(s: ViewAsScope | undefined, fn: () => T): T {
  return s ? scope.run(s, fn) : fn();
}

/** The scope this code runs in, if any. */
export function viewingAs(): ViewAsScope | undefined {
  return scope.getStore();
}
