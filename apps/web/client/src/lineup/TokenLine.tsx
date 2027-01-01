import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { text } from "../text.js";
import { classBg } from "../components/classColors.js";
import { classWord } from "./buffWords.js";
import { useHighlight } from "./highlight.js";
import { GROUP_CLASSES, type TokenCount, type TokenSlot } from "./tierTokens.js";

// A raid card's line under its title (the owner, 2027-01-01; UX's
// role-pills board): the role counts as colour and number, a divider, a plain
// grey pill per tier token group with how many placed can use it (a thin
// stripe of its three class colours under the words), then the slots it drops
// in muted text. Every pill lights who it names, as the page's one highlight
// (highlight.ts). It never wraps: slots that don't fit whole are left out, and
// the token pills' tooltip and label always name them and the classes.

const T = text.lineup;

const classesOf = (c: TokenCount) => GROUP_CLASSES[c.group].map(classWord).join(", ");

/** Shows its words only where they fit whole, so a narrow card leaves them out rather than cutting or wrapping them. */
function IfFits({ words }: { words: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const b = box.current;
    const i = inner.current;
    if (!b || !i) return;
    const check = () => setFits(i.scrollWidth <= b.clientWidth + 0.5);
    check();
    const watch = new ResizeObserver(check);
    watch.observe(b);
    return () => watch.disconnect();
  }, [words]);
  return (
    <span ref={box} aria-hidden="true" className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-zinc-400">
      <span ref={inner} className={`inline-block ${fits ? "" : "invisible"}`}>
        {words}
      </span>
    </span>
  );
}

function TokenPill({ c, large, slots }: { c: TokenCount; large: boolean; slots: string }) {
  const h = useHighlight();
  const on = h?.light?.kind === "token" && h.light.group === c.group;
  const who = T.tokenWho(T.tokenGroup[c.group], classesOf(c));
  const words = T.tokenPill(T.tokenGroup[c.group], c.count);
  return (
    <button
      type="button"
      title={`${who} · ${slots}`}
      aria-pressed={on}
      aria-label={T.tokenLabel(words, `${who} · ${slots}`)}
      onClick={() => h?.toggle({ kind: "token", group: c.group })}
      className={`inline-flex shrink-0 cursor-pointer flex-col justify-center rounded-full border border-transparent bg-zinc-800 whitespace-nowrap text-zinc-100 hover:border-zinc-500 ${large ? "min-h-11 gap-1 px-3 text-sm" : "h-6 gap-[2px] px-2 pt-px pb-[3px] text-xs"} ${on ? "buff-on" : ""}`}
    >
      {/* Room for a small icon before the words later (the owner asked; none yet). */}
      <span className={large ? "leading-5" : "leading-[14px]"}>{words}</span>
      <span aria-hidden="true" className={`flex gap-[2px] ${large ? "h-1" : "h-[3px]"}`}>
        {GROUP_CLASSES[c.group].map((cls) => (
          <span key={cls} className={`flex-1 rounded-full ${classBg(cls)}`} />
        ))}
      </span>
    </button>
  );
}

/** The line: one line on a card; on a phone the role pills and slots on a line, the 44 px token pills under them. */
export function TokenLine({ roles, slots, counts, large = false }: { roles: ReactNode; slots: readonly TokenSlot[]; counts: TokenCount[]; large?: boolean }) {
  const slotWords = slots.map((s) => T.tokenSlot[s]).join(", ");
  const tokens = slots.length > 0 && (
    <div role="group" aria-label={T.tokenLine(slotWords)} className={`flex shrink-0 items-center ${large ? "gap-1.5" : "gap-1"}`}>
      {counts.map((c) => (
        <TokenPill key={c.group} c={c} large={large} slots={slotWords} />
      ))}
    </div>
  );
  const slotsText = slots.length > 0 && <IfFits words={slotWords} />;
  if (large)
    return (
      <div className="flex flex-col gap-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          {roles}
          <span className="ml-1 flex min-w-0 flex-1">{slotsText}</span>
        </div>
        {tokens}
      </div>
    );
  return (
    <div className="flex min-w-0 items-center gap-1 text-xs">
      {roles}
      {tokens && <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-[#3f3f46]" />}
      {tokens}
      <span className="ml-1 flex min-w-0 flex-1">{slotsText}</span>
    </div>
  );
}
