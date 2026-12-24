// Live updates (D6): one EventSource on /api/events. The server sends only
// which guilds changed ({"guildIds": [...]}, or {"all": true}); the page then
// refetches through the API as usual. This module has no React in it, so
// tests drive it with a fake EventSource and fake timers.

export type LiveChange = { guildIds: string[] } | { all: true };
export type LiveClosedReason = "signed_out" | "not_allowed";

type SourceLike = {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  close(): void;
};
export type SourceConstructor = new (url: string) => SourceLike;

export type LiveOptions = {
  /** The EventSource constructor (window.EventSource in the browser). */
  EventSource: SourceConstructor;
  /** Refetch what changed; `{ all: true }` on every (re)connect. `fromOthers` is false for a (re)connect and for the page's own changes. */
  invalidate: (change: LiveChange, fromOthers: boolean) => void;
  /** The stream was closed for good: show the signed-out page, or the closed one. */
  onClosed?: (reason: LiveClosedReason) => void;
  /** Down for PAUSED_AFTER_MS while the page is visible (true), and back (false). */
  onPaused?: (paused: boolean) => void;
  /** Whether the page is visible; a hidden page closes its stream after HIDDEN_CLOSE_MS. */
  isVisible?: () => boolean;
  random?: () => number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

export const EVENTS_PATH = "/api/events";
/** A reconnect waits a random 0 to 5 s on top of its backoff, so a deploy's reconnects spread out. */
export const JITTER_MS = 5_000;
/** Backoff before each reconnect: none the first time (just the jitter), then 5 s, doubling, at most 60 s. */
export const BACKOFF_MS = [0, 5_000, 10_000, 20_000, 40_000, 60_000];
export const PAUSED_AFTER_MS = 10_000;
export const HIDDEN_CLOSE_MS = 5 * 60_000;
/** The page's own changes are ignored for this long (it already shows them). */
export const OWN_CHANGE_MS = 3_000;

// Guild ids this page changed recently ("*" for a change without one, such as creating a guild).
const ownChanges = new Map<string, number>();

/** Call after this page's own change succeeds, so the stream's echo isn't shown as someone else's. */
export function noteOwnChange(guildId: string | undefined, now: number = Date.now()): void {
  ownChanges.set(guildId ?? "*", now + OWN_CHANGE_MS);
}

/** The guild an API path is about (/api/guilds/<id>/…), if any. */
export function guildOfPath(path: string): string | undefined {
  return /^\/api\/guilds\/([0-9a-f-]{36})(?:\/|$)/i.exec(path)?.[1];
}

/** What of a change came from others, or undefined when it was all this page's own. */
export function othersPart(change: LiveChange, now: number = Date.now()): LiveChange | undefined {
  const recent = (key: string) => (ownChanges.get(key) ?? 0) > now;
  if (recent("*")) return undefined;
  if ("all" in change) return change;
  const guildIds = change.guildIds.filter((id) => !recent(id));
  return guildIds.length > 0 ? { guildIds } : undefined;
}

/** For tests: forget the page's own changes. */
export function resetOwnChanges(): void {
  ownChanges.clear();
}

export type LiveConnection = {
  /** Stops it for good. */
  stop(): void;
  /** Call on visibilitychange: hidden for HIDDEN_CLOSE_MS closes the stream; visible again reconnects (and refetches). */
  visibilityChanged(): void;
};

/** Connects and keeps the stream up. */
export function connectLive(options: LiveOptions): LiveConnection {
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const isVisible = options.isVisible ?? (() => true);

  let source: SourceLike | undefined;
  let stopped = false;
  let failures = 0;
  let reconnect: unknown;
  let pausedTimer: unknown;
  let paused = false;
  let hiddenTimer: unknown;

  const setPaused = (value: boolean) => {
    if (paused === value) return;
    paused = value;
    options.onPaused?.(value);
  };

  const drop = () => {
    source?.close();
    source = undefined;
  };

  const down = () => {
    if (pausedTimer !== undefined || paused) return;
    pausedTimer = setTimer(() => {
      pausedTimer = undefined;
      if (!stopped && !source && isVisible()) setPaused(true);
    }, PAUSED_AFTER_MS);
  };

  const scheduleReconnect = (base: number) => {
    if (stopped || reconnect !== undefined) return;
    down();
    reconnect = setTimer(() => {
      reconnect = undefined;
      open();
    }, base + Math.floor(random() * JITTER_MS));
  };

  const stopFor = (reason?: LiveClosedReason) => {
    stopped = true;
    drop();
    if (reconnect !== undefined) clearTimer(reconnect);
    if (pausedTimer !== undefined) clearTimer(pausedTimer);
    if (hiddenTimer !== undefined) clearTimer(hiddenTimer);
    setPaused(false);
    if (reason) options.onClosed?.(reason);
  };

  function open() {
    if (stopped || source) return;
    const es = new options.EventSource(EVENTS_PATH);
    source = es;
    es.addEventListener("ready", () => {
      if (source !== es) return;
      failures = 0;
      if (pausedTimer !== undefined) clearTimer(pausedTimer);
      pausedTimer = undefined;
      setPaused(false);
      // A change may have landed before the stream opened, or while it was down.
      options.invalidate({ all: true }, false);
    });
    es.addEventListener("change", (event) => {
      if (source !== es) return;
      const change = parseChange(event.data);
      if (!change) return;
      // Always refetch: another officer may have changed the same guild just after us.
      // The page's own changes only skip "Updated just now" and the announcement.
      const theirs = othersPart(change, now());
      if (theirs) {
        options.invalidate(theirs, true);
        const own = "all" in change || "all" in theirs ? [] : change.guildIds.filter((id) => !theirs.guildIds.includes(id));
        if (own.length > 0) options.invalidate({ guildIds: own }, false);
      } else options.invalidate(change, false);
    });
    es.addEventListener("closed", (event) => {
      if (source !== es) return;
      // Close it ourselves: left alone, EventSource would reconnect.
      drop();
      const reason = parseReason(event.data);
      if (reason === "signed_out" || reason === "not_allowed") stopFor(reason);
      else if (reason === "replaced") stopFor();
      else scheduleReconnect(0); // restarting: back after the jitter
    });
    es.addEventListener("error", () => {
      if (source !== es) return;
      // Our own reconnect, with backoff (a 503 or 429 would otherwise stop EventSource for good, or hammer).
      drop();
      const base = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
      failures += 1;
      scheduleReconnect(base);
    });
  }

  open();

  const visibilityChanged = () => {
    if (stopped) return;
    if (isVisible()) {
      if (hiddenTimer !== undefined) clearTimer(hiddenTimer);
      hiddenTimer = undefined;
      if (!source && reconnect === undefined) open();
      return;
    }
    if (hiddenTimer !== undefined) return;
    hiddenTimer = setTimer(() => {
      hiddenTimer = undefined;
      if (isVisible()) return;
      drop();
      if (reconnect !== undefined) clearTimer(reconnect);
      reconnect = undefined;
      if (pausedTimer !== undefined) clearTimer(pausedTimer);
      pausedTimer = undefined;
      setPaused(false);
    }, HIDDEN_CLOSE_MS);
  };
  return { stop: () => stopFor(), visibilityChanged };
}

function parseChange(data: unknown): LiveChange | undefined {
  try {
    const body = JSON.parse(String(data)) as { all?: unknown; guildIds?: unknown };
    if (body.all === true) return { all: true };
    if (Array.isArray(body.guildIds) && body.guildIds.every((id) => typeof id === "string")) {
      return { guildIds: body.guildIds as string[] };
    }
  } catch {
    // Not ours: ignore it.
  }
  return undefined;
}

function parseReason(data: unknown): string | undefined {
  try {
    const reason = (JSON.parse(String(data)) as { reason?: unknown }).reason;
    return typeof reason === "string" ? reason : undefined;
  } catch {
    return undefined;
  }
}
