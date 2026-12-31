import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** `sub` is a second line; a disabled item stays reachable, so its reason is read too. */
export type MenuItem = { label: string; onPick: () => void; danger?: boolean; sub?: string; disabled?: boolean };

/**
 * A ⋯ menu (the menu button pattern): a button that opens a menu of items,
 * moved through with the arrow keys, Home and End; Tab closes it, a dropdown
 * from 640 px and a bottom sheet below. Escape or a click outside closes
 * it, and focus goes back to its button. No items, no menu.
 */
/** A ⋯ button opening a menu; `trigger` swaps the ⋯ for words (with `triggerClass`), such as "+ Add a raid". */
export function Menu({ label, items, trigger, triggerClass }: { label: string; items: MenuItem[]; trigger?: ReactNode; triggerClass?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    list.current?.querySelector("button")?.focus();
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) {
        setOpen(false);
        if (e instanceof KeyboardEvent) button.current?.focus();
      }
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [open]);
  if (items.length === 0) return null;
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-label={trigger ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={trigger ? triggerClass : "inline-flex size-11 items-center justify-center rounded-md text-xl text-zinc-300 hover:bg-zinc-800"}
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
            const all = [...(list.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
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
          className="fixed inset-x-0 bottom-0 z-40 flex flex-col gap-1 rounded-t-2xl border border-line bg-surface p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-xl max-h-[70dvh] overflow-y-auto sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-12 sm:w-64 sm:rounded-xl"
        >
          {items.map((item, i) => (
            <button
              key={i}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                setOpen(false);
                button.current?.focus();
                item.onPick();
              }}
              className={`flex min-h-11 flex-col justify-center rounded-md px-3 py-1 text-left ${item.disabled ? "cursor-default text-muted" : `hover:bg-zinc-800 ${item.danger ? "text-red-300" : "text-zinc-100"}`}`}
            >
              {item.label}
              {item.sub && <span className="text-xs text-muted">{item.sub}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
