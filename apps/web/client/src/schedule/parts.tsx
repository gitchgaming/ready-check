import { useState, type ReactNode } from "react";
import { useAutoClose } from "../components/Saved.js";
import { text } from "../text.js";
import { dayOf, rangeOf, zoneName, type PageNight, type PageRaid } from "./api.js";

// Pieces the Schedule and Night pages share: raid tiles, a night's time
// range (never split across lines), tags and the toast.

const S = text.schedule;

/** Each raid's tile color, by its size (the design spec; owner's pick, 2026-12-29): its size is always written on it, and its name beside it. */
// Raid sizes' colours, all with white text: 40 gold, 20 cyan, 10 slate
// (owner decision), kept apart from the role, selection and called-out colours.
const TILE: Record<number, string> = { 40: "bg-[#a16207]", 20: "bg-[#0e7490]", 10: "bg-[#475569]" };
/** The same colours, darker, for a raid that's over or off: never opacity, which fades the number too. */
const QUIET: Record<number, string> = { 40: "bg-[#5e3d13]", 20: "bg-[#10424f]", 10: "bg-[#2f3946]" };
/** A tile's background and its white text, together, so no tile inherits an off-white (QA: 4.47:1). */
export const sizeTile = (size: number, quiet = false) => (quiet ? `${QUIET[size] ?? "bg-zinc-800"} text-zinc-300` : `${TILE[size] ?? "bg-zinc-700"} text-white`);

export function RaidTile({ raid, small = false, quiet = false }: { raid: Pick<PageRaid, "instance" | "size">; small?: boolean; quiet?: boolean }) {
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-md font-semibold ${sizeTile(raid.size, quiet)} ${small ? "size-7 text-xs" : "size-10 text-sm"}`}>
      {raid.size}
    </span>
  );
}

/** "8:00–11:00 PM CT", kept on one line. */
export function Range({ startsAt, endsAt, zone, withZone = true }: { startsAt: string; endsAt: string; zone: string; withZone?: boolean }) {
  return <span className="whitespace-nowrap">{`${rangeOf(startsAt, endsAt, zone)}${withZone ? ` ${zoneName(zone)}` : ""}`}</span>;
}

/** A night's heading, "Wednesday, Dec 30 · 8:00–11:00 PM CST"; on a phone the time has its own line, with no dot left hanging. */
export function NightWhen({ startsAt, endsAt, zone }: { startsAt: string; endsAt: string; zone: string }) {
  return (
    <>
      {dayOf(startsAt, zone)}
      <span className="max-sm:hidden"> · </span>
      {/* A long one may wrap on a phone, rather than run into the tag beside it. */}
      <span className="max-sm:block sm:whitespace-nowrap">{`${rangeOf(startsAt, endsAt, zone)} ${zoneName(zone)}`}</span>
    </>
  );
}

export function Tag({ tone, children }: { tone: "off" | "muted" | "warn" | "done"; children: ReactNode }) {
  const cls = tone === "off" ? "border-accent-line bg-accent-soft text-indigo-200" : tone === "warn" ? "border-amber-700 bg-warning-ground text-amber-200" : tone === "done" ? "border-green-800 bg-[#0f2e1a] text-green-300" : "border-line-strong text-muted";
  return <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}

/** A raid's name beside its size tile, which already says the size: "Main group: Barrow Deeps". */
export const raidTitle = (r: Pick<PageRaid, "name" | "kind" | "title">) => (r.title ? `${r.title}: ${r.kind}` : r.name);

/** Who's in, out of how many: 40 on a Mandatory night (it needs the whole roster), an Optional one's raids' sizes added up. */
export const FULL_RAID = 40;
export const wantedOn = (night: Pick<PageNight, "kind" | "raids">) =>
  night.kind === "MANDATORY" ? FULL_RAID : night.raids.reduce((sum, r) => sum + (r.cancelled ? 0 : r.size), 0);

/** A night's people as a fraction, "38/40" beside a people icon. */
export function PeopleCount({ night }: { night: PageNight }) {
  const n = night.kind === "MANDATORY" ? night.counts.in : night.counts.signedUp;
  const of = wantedOn(night);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M7 9a3 3 0 100-6 3 3 0 000 6z M2 17c0-3 2-5 5-5s5 2 5 5 M14 9a2.5 2.5 0 100-5 M15 12c2 .5 3 2 3 5" />
      </svg>
      <span aria-hidden="true">{`${n}/${of}`}</span>
      <span className="sr-only">{S.people(n, of)}</span>
    </span>
  );
}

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
/** brief: a small "Saved ✓", or the words where a row moved out of sight (UX, 2027-01-01), at the content's bottom left that hides by itself after 3 s, with no Close (UX, Night D). */
export type Toast = { words: string; tone: "done" | "problem"; undo?: () => void; quiet?: string; brief?: boolean };

export function useToast() {
  return useState<Toast>();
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
        {toast.words === S.done.saved && <span aria-hidden="true">{text.setup.savedMark}</span>}
        <span className={toast.words === S.done.saved ? "sr-only" : ""}>{toast.words}</span>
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

// How full a night's bar is, on the Night page and the calendar (owner, 2026-12-30). Fixed for now, named so they can become
// officers' settings later (docs/future-features.md).
/** Yellow from this share of the target (30 of 40); red below it. */
const NEAR_SHARE = 0.75;
export type BarLevel = "full" | "near" | "low";
export function barLevel(n: number, target: number): BarLevel {
  return n >= target ? "full" : n >= Math.ceil(target * NEAR_SHARE) ? "near" : "low";
}
export const LEVEL_FILL: Record<BarLevel, string> = {
  full: "[&::-moz-progress-bar]:bg-[#22c55e] [&::-webkit-progress-value]:bg-[#22c55e]",
  near: "[&::-moz-progress-bar]:bg-[#facc15] [&::-webkit-progress-value]:bg-[#facc15]",
  low: "[&::-moz-progress-bar]:bg-[#ef4444] [&::-webkit-progress-value]:bg-[#ef4444]",
};
