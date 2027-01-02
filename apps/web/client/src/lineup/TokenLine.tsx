import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { text } from "../text.js";
import { classBg } from "../components/classColors.js";
import { classWord } from "./buffWords.js";
import { useHighlight } from "./highlight.js";
import { GROUP_CLASSES, type TokenCount, type TokenSlot } from "./tierTokens.js";

// A raid card's tier tokens (the owner, 2027-01-01; UX's
// heading-desktop-and-phone board): the slots the raid drops in muted text,
// then a plain header per token group, "Harbinger 3" with a thin stripe of its
// three class colours under it, with no pill or border. A header lights who
// can use that token, as the page's one highlight (highlight.ts); selected, it
// takes a soft grey background. The class names are only in the tooltip and
// label. TokenHeaders is the part the phone's Details panel reuses; RaidHeadRow
// is the desktop card's second row, with the role circles at the far right.

const T = text.lineup;

const classesOf = (c: TokenCount) => GROUP_CLASSES[c.group].map(classWord).join(", ");

function TokenHeader({ c, slots, large }: { c: TokenCount; slots: string; large: boolean }) {
  const h = useHighlight();
  const on = h?.light?.kind === "token" && h.light.group === c.group;
  const who = `${T.tokenWho(T.tokenGroup[c.group], classesOf(c))} · ${slots}`;
  const words = T.tokenPill(T.tokenGroup[c.group], c.count);
  return (
    <button
      type="button"
      title={who}
      aria-pressed={on}
      aria-label={T.tokenLabel(words, who)}
      onClick={() => h?.toggle({ kind: "token", group: c.group })}
      className={`inline-flex ${large ? "h-11" : "h-7"} shrink-0 cursor-pointer flex-col items-stretch justify-center gap-[3px] rounded-[7px] px-[7px] text-xs leading-[14px] whitespace-nowrap pointer-coarse:h-11 ${on ? "bg-[#3f3f46] text-white" : "text-[#e4e4e7] hover:bg-zinc-800"}`}
    >
      {/* Room for a small icon before the words later (the owner asked; none yet). */}
      <span>{words}</span>
      <span aria-hidden="true" className="flex h-[3px] gap-[2px]">
        {GROUP_CLASSES[c.group].map((cls) => (
          <span key={cls} className={`flex-1 rounded-full ${classBg(cls)}`} />
        ))}
      </span>
    </button>
  );
}

/**
 * The slots and the three token headers, or nothing for a raid with no tokens.
 * `tight` puts the slots on two 11 px lines, for a card too narrow for one.
 * `oneLine` never wraps (the desktop row measures it); otherwise it wraps on a narrow phone.
 * `large` makes each header a 44 px tap target, for the phone.
 */
export function TokenHeaders({ slots, counts, tight = false, oneLine = false, large = false }: { slots: readonly TokenSlot[]; counts: TokenCount[]; tight?: boolean; oneLine?: boolean; large?: boolean }) {
  if (slots.length === 0) return null;
  const slotWords = slots.map((s) => T.tokenSlot[s]).join(", ");
  return (
    <div role="group" aria-label={T.tokenLine(slotWords)} className={`flex items-center gap-1 ${oneLine ? "shrink-0" : "min-w-0 flex-wrap"}`}>
      <span aria-hidden="true" className={`mr-1 shrink-0 text-zinc-400 ${tight ? "max-w-[6.5rem] text-[11px] leading-[13px]" : "text-xs whitespace-nowrap"}`}>
        {slotWords}
      </span>
      {/* The three tokens stay together: when they don't fit beside the slots, the slots take their own line above them (UX). */}
      <span className="flex items-center gap-1">
        {counts.map((c) => (
          <TokenHeader key={c.group} c={c} slots={slotWords} large={large} />
        ))}
      </span>
    </div>
  );
}

/** The row's two 12 px gaps around its spacer, plus 8 px so the tokens never touch the role circles. */
const GAPS = 32;

/** A desktop raid card's second row: tokens at the left, role circles at the far right, never wrapping. */
export function RaidHeadRow({ roles, slots, counts }: { roles: ReactNode; slots: readonly TokenSlot[]; counts: TokenCount[] }) {
  const row = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  const slotWords = slots.map((s) => T.tokenSlot[s]).join(", ");
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    // Whether the row fits with the slots on one 12 px line, measured from a hidden copy so going tight never flips it back.
    const check = () => {
      const probe = el.querySelector<HTMLElement>("[data-probe]");
      const group = el.querySelector<HTMLElement>("[role=group]");
      const circles = el.querySelector<HTMLElement>("[data-roles]");
      if (!probe || !group || !circles) return;
      const slotsNow = group.firstElementChild as HTMLElement;
      const need = group.scrollWidth - slotsNow.offsetWidth + probe.offsetWidth + circles.offsetWidth + GAPS;
      setTight(need > el.clientWidth);
    };
    check();
    // The row, and the probe and headers too: their widths change when the web font arrives, which doesn't resize the row.
    const watch = new ResizeObserver(check);
    watch.observe(el);
    for (const part of el.querySelectorAll("[data-probe], [role=group] > button, [data-roles]")) watch.observe(part);
    void document.fonts?.ready.then(check);
    return () => watch.disconnect();
  }, [slotWords, counts]);
  return (
    <div ref={row} className="relative flex min-h-7 min-w-0 items-center gap-3">
      <TokenHeaders slots={slots} counts={counts} tight={tight} oneLine />
      <span className="flex-1" />
      <span data-roles className="flex shrink-0 items-center gap-1">
        {roles}
      </span>
      {slots.length > 0 && (
        <span data-probe aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 text-xs whitespace-nowrap">
          {slotWords}
        </span>
      )}
    </div>
  );
}
