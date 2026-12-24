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
  /** After any change from others (the gate re-reads the session while it says "starting"). */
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
    let lastSection: Element | null = null;
    const remember = (e: FocusEvent) => {
      lastSection = (e.target as Element | null)?.closest?.("section") ?? null;
    };
    document.addEventListener("focusin", remember);

    const live = connectLive({
      EventSource,
      isVisible: () => document.visibilityState === "visible",
      onPaused: setPaused,
      onClosed: (reason) => callbacks.current.onClosed(reason),
      invalidate: (change, fromOthers) => {
        invalidateFor(queries, change);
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
        callbacks.current.onChange?.();
        // If what had focus is gone, focus its step's heading (or the page's), never the top of the page.
        setTimeout(() => {
          if (document.activeElement && document.activeElement !== document.body) return;
          const section = lastSection?.isConnected ? lastSection : null;
          const heading = (section ?? document.querySelector("main"))?.querySelector<HTMLElement>("h2, h3");
          if (!heading) return;
          heading.tabIndex = -1;
          heading.focus();
        }, 600);
      },
    });
    const visibility = () => live.visibilityChanged();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      live.stop();
      if (announceTimer) clearTimeout(announceTimer);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("focusin", remember);
    };
  }, [queries]);

  const now = Date.now();
  const value: Live = {
    revision: (id) => (revisions[id] ?? 0) + (revisions["*"] ?? 0),
    recent: (id) => (recent[id] ?? 0) > now || (recent["*"] ?? 0) > now,
  };
  return (
    <LiveContext.Provider value={value}>
      {paused && (
        <p className="text-sm text-zinc-400" role="status">
          {text.live.paused}
        </p>
      )}
      {children}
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
