import { useEffect, useId, useRef, useState } from "react";

export type MenuItem = { label: string; onPick: () => void; danger?: boolean };

/**
 * A ⋯ menu: a real button that opens a list of real buttons, a dropdown
 * from 640 px and a bottom sheet below. Escape or a click outside closes
 * it, and focus goes back to its button. No items, no menu.
 */
export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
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
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex size-11 items-center justify-center rounded-md text-xl text-zinc-300 hover:bg-zinc-800"
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div
          ref={list}
          id={id}
          className="fixed inset-x-0 bottom-0 z-40 flex flex-col gap-1 rounded-t-2xl border border-line bg-surface p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-12 sm:w-64 sm:rounded-xl"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                setOpen(false);
                button.current?.focus();
                item.onPick();
              }}
              className={`min-h-11 rounded-md px-3 text-left hover:bg-zinc-800 ${item.danger ? "text-red-300" : "text-zinc-100"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
