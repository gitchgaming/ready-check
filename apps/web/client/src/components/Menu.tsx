import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "./useDismiss.js";

/** `sub` is a second line; a disabled item stays reachable, so its reason is read too. */
export type MenuItem = {
  label: string;
  onPick: () => void;
  danger?: boolean;
  sub?: string;
  disabled?: boolean;
  /** A group's heading, shown above this item (the started night's "That night" and "This raid"). */
  group?: string;
  /** The state it's in now: a check, and a menuitemradio that says so. */
  checked?: boolean;
  /** A short note at the right ("counts against them"). */
  hint?: string;
};

/**
 * A ⋯ menu (the menu button pattern): a button that opens a menu of items,
 * moved through with the arrow keys, Home and End; Tab closes it, a dropdown
 * from 640 px and a bottom sheet below. Escape or a click outside closes
 * it, and focus goes back to its button. No items, no menu.
 */
/** A ⋯ button opening a menu (`small`: 32 px with a mouse, for a slim row; never size it from outside, which reaches the items too); `trigger` swaps the ⋯ for words (with `triggerClass`), such as "+ Add a raid". */
export function Menu({ label, items, trigger, triggerClass, small = false, named = false }: { label: string; items: MenuItem[]; small?: boolean; trigger?: ReactNode; triggerClass?: string; /** The trigger is named by `label` even with words of its own (a mark: "Eldra Sunfall, Hyjal Summit 1: was there"). */ named?: boolean }) {
  const [open, setOpen] = useState(false);
  // From the page's left half it opens rightwards, so it never covers the side menu.
  const [rightwards, setRightwards] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) list.current?.querySelector("button")?.focus();
  }, [open]);
  useDismiss(open, () => setOpen(false), list, button);
  if (items.length === 0) return null;
  // Where any item has a check, every item keeps its column, so the words line up (UX).
  const checks = items.some((i) => i.checked !== undefined);
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-label={trigger && !named ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={(e) => {
          setRightwards(e.currentTarget.getBoundingClientRect().left * 2 - window.innerWidth <= 0);
          setOpen((o) => !o);
        }}
        className={trigger ? triggerClass : `inline-flex items-center justify-center rounded-md text-xl text-zinc-300 hover:bg-zinc-800 ${small ? "size-8 pointer-coarse:size-11" : "size-11"}`}
      >
        {trigger ?? <span aria-hidden="true">⋯</span>}
      </button>
      {open && (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            const all = [...(list.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem],[role=menuitemradio]") ?? [])];
            const at = all.indexOf(document.activeElement as HTMLButtonElement);
            const go = (i: number) => {
              e.preventDefault();
              all[(i + all.length) % all.length]?.focus();
            };
            if (e.key === "ArrowDown") go(at + 1);
            else if (e.key === "ArrowUp") go(at - 1);
            else if (e.key === "Home") go(0);
            else if (e.key === "End") go(all.length - 1);
            else if (e.key === "Tab") setOpen(false);
          }}
          className={`fixed inset-x-0 bottom-0 z-50 flex flex-col gap-1 rounded-t-2xl border border-line bg-surface p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-xl max-h-[70dvh] overflow-y-auto sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-12 sm:w-64 sm:rounded-xl ${rightwards ? "sm:left-0" : "sm:right-0"}`}
        >
          {items.map((item, i) => [
            item.group && (
              <p key={`g${i}`} aria-hidden="true" className={`px-3 pt-2 pb-0.5 text-[11px] font-bold tracking-[0.05em] text-muted uppercase ${i > 0 ? "mt-1 border-t border-line pt-3" : ""}`}>
                {item.group}
              </p>
            ),
            <button
              key={i}
              type="button"
              role={item.checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={item.checked}
              tabIndex={-1}
              aria-disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                setOpen(false);
                button.current?.focus();
                item.onPick();
              }}
              className={`flex min-h-11 shrink-0 flex-col justify-center rounded-md px-3 py-1 text-left ${item.disabled ? "cursor-default text-muted" : `hover:bg-zinc-800 ${item.danger ? "text-red-300" : "text-zinc-100"}`}`}
            >
              {!checks && !item.hint ? (
                item.label
              ) : (
                <span className="flex items-center gap-2">
                  {checks && (
                    <span aria-hidden="true" className="w-4 text-green-400">
                      {item.checked ? "✓" : ""}
                    </span>
                  )}
                  <span className="flex-1">{item.label}</span>
                  {item.hint && <span className="text-xs text-muted">{item.hint}</span>}
                </span>
              )}
              {item.sub && <span className="text-xs text-muted">{item.sub}</span>}
            </button>,
          ])}
        </div>
      )}
    </div>
  );
}
