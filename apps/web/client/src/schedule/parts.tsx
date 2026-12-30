import { useState, type ReactNode } from "react";
import { useAutoClose } from "../components/Saved.js";
import { text } from "../text.js";
import { rangeOf, zoneName, type PageRaid } from "./api.js";

// Pieces the Schedule and Night pages share: raid tiles, a night's time
// range (never split across lines), tags and the toast.

const S = text.schedule;

/** Each raid's tile color, by its size (the design spec; owner's pick, 2026-12-29): its size is always written on it, and its name beside it. */
// Raid sizes' colours, all with white text: 40 gold, 20 cyan, 10 slate
// (owner decision), kept apart from the role, selection and called-out colours.
const TILE: Record<number, string> = { 40: "bg-[#a16207]", 20: "bg-[#0e7490]", 10: "bg-[#475569]" };
/** A tile's background and its white text, together, so no tile inherits an off-white (QA: 4.47:1). */
export const sizeTile = (size: number) => `${TILE[size] ?? "bg-zinc-700"} text-white`;

export function RaidTile({ raid, small = false }: { raid: Pick<PageRaid, "instance" | "size">; small?: boolean }) {
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-md font-semibold text-white ${sizeTile(raid.size)} ${small ? "size-7 text-xs" : "size-10 text-sm"}`}>
      {raid.size}
    </span>
  );
}

/** "8:00–11:00 PM CT", kept on one line. */
export function Range({ startsAt, endsAt, zone, withZone = true }: { startsAt: string; endsAt: string; zone: string; withZone?: boolean }) {
  return <span className="whitespace-nowrap">{`${rangeOf(startsAt, endsAt, zone)}${withZone ? ` ${zoneName(zone)}` : ""}`}</span>;
}

export function Tag({ tone, children }: { tone: "off" | "muted" | "warn"; children: ReactNode }) {
  const cls = tone === "off" ? "border-accent-line bg-accent-soft text-indigo-200" : tone === "warn" ? "border-amber-700 bg-warning-ground text-amber-200" : "border-line-strong text-muted";
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}

/** A raid's name beside its size tile, which already says the size: "Main group: Barrow Deeps". */
export const raidTitle = (r: Pick<PageRaid, "name" | "kind" | "title">) => (r.title ? `${r.title}: ${r.kind}` : r.name);

/** A night's raids in a few words: "2 × Barrow Deeps · Onyxia's Lair". */
export function raidsSummary(raids: Pick<PageRaid, "kind" | "cancelled">[]): string {
  const counts = new Map<string, number>();
  for (const r of raids) if (!r.cancelled) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => (n > 1 ? `${n} × ${kind}` : kind)).join(" · ");
}

/** A raid's name, with its title first when it has one ("Main group: Barrow Deeps (10)"). */
// A titled raid's name is its title, and its kind the raid ("Barrow Deeps").
export const raidLabel = (r: Pick<PageRaid, "name" | "kind" | "title" | "size">) => `${raidTitle(r)} (${r.size})`;

/** quiet: no toast, only the words for screen readers; the page shows "Saved ✓" by the heading this names (UX's Undo rule). */
/** brief: a small "Saved ✓" at the content's bottom left that hides by itself after 3 s, with no Close (UX, Night D). */
export type Toast = { words: string; tone: "done" | "problem"; undo?: () => void; quiet?: string; brief?: boolean };

export function useToast(): [Toast | undefined, (t: Toast | undefined) => void] {
  const [toast, setToast] = useState<Toast>();
  return [toast, setToast];
}

export function ToastLine({ toast, onClose }: { toast: Toast | undefined; onClose: () => void }) {
  const hold = useAutoClose(toast && !toast.quiet ? toast : undefined, onClose, toast?.brief ? 3000 : 8000);
  if (!toast) return null;
  if (toast.brief && toast.tone === "done")
    return (
      <p
        role="status"
        className="pointer-events-none fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-4 z-30 rounded-full border border-line-strong bg-zinc-900 px-3 py-1.5 text-sm text-green-300 shadow-lg lg:bottom-6 lg:left-[calc(15.5rem+2.5rem)]"
      >
        <span aria-hidden="true">{text.setup.savedMark}</span>
        <span className="sr-only">{toast.words}</span>
      </p>
    );
  // A quiet problem is said under its control (InlineProblem), which is the alert.
  if (toast.quiet && toast.tone === "problem") return null;
  if (toast.quiet)
    return (
      <p role="status" className="sr-only">
        {toast.words}
      </p>
    );
  return (
    <>
      {/* Room below the page while a toast stays, so it never covers the end of the page (UX: night-cancel-390). */}
      <div aria-hidden="true" className="h-20 shrink-0 lg:h-14" />
      <div
        {...hold}
        role={toast.tone === "problem" ? "alert" : "status"}
        className={`fixed inset-x-4 bottom-20 z-30 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border p-3 shadow-xl lg:bottom-6 ${toast.tone === "problem" ? "border-red-500 bg-zinc-900" : "border-line-strong bg-zinc-900"}`}
      >
        <span className="grow">{toast.words}</span>
        {toast.undo && (
          <button type="button" onClick={toast.undo} className="min-h-11 rounded-md px-3 font-semibold text-indigo-200 hover:bg-zinc-800">
            {S.undo}
          </button>
        )}
        <button type="button" onClick={onClose} className="min-h-11 rounded-md px-3 text-indigo-200 hover:bg-zinc-800">
          {S.close}
        </button>
      </div>
    </>
  );
}
