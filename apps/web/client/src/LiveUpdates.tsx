import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { connectLive, type LiveChange, type LiveClosedReason } from "./live.js";
import { text } from "./text.js";

// The React side of live updates (D6): one stream per page behind the gate.
// Others' changes refetch quietly, mark what changed for a moment, and are
// announced to screen readers once per burst. Nothing moves focus, closes
// a picker or resets a form: refetched data re-renders in place.

/** How long a changed guild shows "Updated just now". */
const MARK_MS = 5_000;
/** Others' changes are announced once per this long. */
const ANNOUNCE_MS = 2_000;

type Live = { revision: (guildId: string) => number; recent: (guildId: string) => boolean };
const LiveContext = createContext<Live>({ revision: () => 0, recent: () => false });

/** For a guild: a number that goes up on each change someone else made, and whether one just did. */
export function useLiveGuild(guildId: string | undefined): { revision: number; recent: boolean } {
  const live = useContext(LiveContext);
  return guildId ? { revision: live.revision(guildId), recent: live.recent(guildId) } : { revision: 0, recent: false };
}

/** Refetches what a change touched; everything on `all`. */
export function invalidateFor(queries: QueryClient, change: LiveChange): void {
  if ("all" in change) {
    void queries.invalidateQueries();
    return;
  }
  void queries.invalidateQueries({ queryKey: ["setup"] });
  void queries.invalidateQueries({ queryKey: ["home"] });
  void queries.invalidateQueries({ queryKey: ["menu"] });
  void queries.invalidateQueries({ queryKey: ["me"] });
  void queries.invalidateQueries({ queryKey: ["player"] });
  for (const id of change.guildIds) {
    void queries.invalidateQueries({ queryKey: ["guild", id] });
    void queries.invalidateQueries({ queryKey: ["holders", id] });
  }
}

export function LiveUpdates({
  children,
  onChange,
  onClosed,
}: {
  children: ReactNode;
  /** After any change, and on every (re)connect (the gate re-reads the session while it says "starting"). */
  onChange?: () => void;
  onClosed: (reason: LiveClosedReason) => void;
}) {
  const queries = useQueryClient();
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<Record<string, number>>({});
  const [paused, setPaused] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const callbacks = useRef({ onChange, onClosed });
  callbacks.current = { onChange, onClosed };

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let announceTimer: ReturnType<typeof setTimeout> | undefined;
    const live = connectLive({
      EventSource,
      isVisible: () => document.visibilityState === "visible",
      onPaused: setPaused,
      onClosed: (reason) => callbacks.current.onClosed(reason),
      invalidate: (change, fromOthers) => {
        invalidateFor(queries, change);
        // On a (re)connect too: a cache may have warmed before the stream opened.
        callbacks.current.onChange?.();
        if (!fromOthers) return;
        const ids = "all" in change ? ["*"] : change.guildIds;
        const until = Date.now() + MARK_MS;
        setRevisions((r) => Object.fromEntries([...Object.entries(r), ...ids.map((id) => [id, (r[id] ?? 0) + 1])]));
        setRecent((r) => Object.fromEntries([...Object.entries(r), ...ids.map((id) => [id, until])]));
        setTimeout(() => setRecent((r) => Object.fromEntries(Object.entries(r).filter(([, t]) => t > Date.now()))), MARK_MS + 50);
        announceTimer ??= setTimeout(() => {
          announceTimer = undefined;
          setAnnouncement((a) => (a === text.live.updated ? `${text.live.updated}\u00a0` : text.live.updated));
        }, ANNOUNCE_MS);
        // Only if something had focus and the refetch removed it: focus its step's heading, without scrolling.
        const focused = document.activeElement;
        if (!focused || focused === document.body) return;
        const section = focused.closest("section");
        setTimeout(() => {
          if (focused.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
          const heading = (section?.isConnected ? section : document.querySelector("main"))?.querySelector<HTMLElement>("h2, h3");
          if (!heading) return;
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }, 600);
      },
    });
    const visibility = () => live.visibilityChanged();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      live.stop();
      if (announceTimer) clearTimeout(announceTimer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [queries]);

  const now = Date.now();
  const value: Live = {
    revision: (id) => (revisions[id] ?? 0) + (revisions["*"] ?? 0),
    recent: (id) => (recent[id] ?? 0) > now || (recent["*"] ?? 0) > now,
  };
  return (
    <LiveContext.Provider value={value}>
      {children}
      {/* Laid over the top edge (the toast has the bottom), so the page never shifts when it appears. */}
      <p
        // Always in the page (sr-only while live), so screen readers announce it when it fills.
        className={paused ? "pointer-events-none fixed inset-x-0 top-0 bg-zinc-900/95 px-4 py-1 text-center text-sm text-zinc-300" : "sr-only"}
        role="status"
      >
        {paused ? text.live.paused : ""}
      </p>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </LiveContext.Provider>
  );
}

/** "Updated just now", for a moment after someone else changed this guild. */
export function UpdatedJustNow({ guildId }: { guildId: string }) {
  const { recent } = useLiveGuild(guildId);
  if (!recent) return null;
  return <p className="text-sm text-indigo-300">{text.live.updatedNow}</p>;
}
