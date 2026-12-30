import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { text } from "../text.js";

export type ComboOption = {
  id: string;
  label: string;
  /** A second line: why it's greyed out, or what picking it does. */
  note?: string;
  /** Greyed out (aria-disabled) and never picked. */
  disabled?: boolean;
  /** Extra words it can be found by. */
  keywords?: string;
  /** Its group's heading; options of a group come together, groups in the order given. */
  group?: string;
};

/**
 * Our own accessible combobox (D5): a text box that filters a list, with
 * the WAI-ARIA combobox pattern (arrows move, Enter picks, Escape closes).
 * No library, so no inline styles under the Content Security Policy.
 * Greyed-out options stay in the list with their reason, and can't be
 * picked. The list opens inline below the box, so it scrolls with the page
 * above a phone's keyboard.
 */
export function Combobox({
  label,
  placeholder,
  options,
  onPick,
  disabled,
  strongPlaceholder,
  hideLabel,
  noMatch,
  onClear,
  clearLabel,
}: {
  label: string;
  /** The placeholder is the current choice, so it reads as a value, not a hint. */
  strongPlaceholder?: boolean;
  placeholder?: string;
  options: ComboOption[];
  onPick: (option: ComboOption) => void;
  disabled?: boolean;
  /** The label for screen readers only, where a heading above already says it. */
  hideLabel?: boolean;
  /** The line shown when nothing matches what's typed. */
  noMatch?: (query: string) => string;
  /** A clear (×) button beside the box, for a choice that may be left empty. */
  onClear?: () => void;
  clearLabel?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label} ${o.keywords ?? ""}`.toLocaleLowerCase().includes(q),
    );
  }, [options, query]);
  const activeOption = open
    ? shown[Math.min(active, shown.length - 1)]
    : undefined;
  // Options under their group headings, in the order the groups first come.
  const groups = useMemo(() => {
    const out: { name: string | undefined; options: ComboOption[] }[] = [];
    for (const o of shown) {
      const last = out.at(-1);
      if (last && last.name === o.group) last.options.push(o);
      else out.push({ name: o.group, options: [o] });
    }
    return out;
  }, [shown]);
  // On a phone the keyboard takes half the screen: bring the box to the top so the list shows under it (UX).
  const opened = () => {
    if (
      !open &&
      typeof matchMedia === "function" &&
      matchMedia("(max-width: 639px)").matches
    )
      input.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    setOpen(true);
  };

  const pick = (option: ComboOption | undefined) => {
    if (!option || option.disabled) return;
    onPick(option);
    setQuery("");
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) opened();
      else setActive((i) => Math.min(i + 1, shown.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      if (open && activeOption) {
        event.preventDefault();
        pick(activeOption);
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
      } else setQuery("");
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={`${id}-input`}
        className={hideLabel ? "sr-only" : "text-sm font-medium text-zinc-300"}
      >
        {label}
      </label>
      <span className="flex gap-2">
        <span className="relative flex min-w-0 grow">
          <input
            ref={input}
            id={`${id}-input`}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-activedescendant={
              activeOption ? `${id}-${activeOption.id}` : undefined
            }
            placeholder={placeholder}
            disabled={disabled}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              opened();
            }}
            onFocus={opened}
            onClick={opened}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
            className={`min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-zinc-100 ${strongPlaceholder ? "placeholder:text-zinc-100" : "placeholder:text-zinc-500"} min-w-0 grow scroll-mt-4 pr-10 disabled:opacity-50`}
          />
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-zinc-400"
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </svg>
        </span>
        {onClear && !disabled && (
          <button
            type="button"
            aria-label={clearLabel}
            onClick={onClear}
            className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-md border border-line-strong text-zinc-300 hover:bg-zinc-800"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
      </span>
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          className="max-h-72 overflow-y-auto rounded-md border border-zinc-700 bg-zinc-900 max-sm:max-h-[50vh]"
        >
          {shown.length === 0 && (
            <li className="px-3 py-3 text-sm text-muted">
              {noMatch ? noMatch(query.trim()) : text.setup.noMatches}
            </li>
          )}
          {groups.map((g, i) =>
            g.name === undefined ? (
              g.options.map(row)
            ) : (
              <li key={g.name} role="presentation">
                <ul role="group" aria-labelledby={`${id}-g${String(i)}`}>
                  <li
                    role="presentation"
                    id={`${id}-g${String(i)}`}
                    className="sticky top-0 bg-zinc-900 px-3 pt-3 pb-1 text-xs font-semibold tracking-wide text-muted uppercase"
                  >
                    {g.name}
                  </li>
                  {g.options.map(row)}
                </ul>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );

  function row(option: ComboOption) {
    return (
      <li
        key={option.id}
        id={`${id}-${option.id}`}
        role="option"
        aria-selected={option === activeOption}
        aria-disabled={option.disabled || undefined}
        // Keep focus in the box, so a click picks before the blur closes the list.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => pick(option)}
        className={`flex min-h-11 flex-col justify-center px-3 py-2 ${
          option.disabled
            ? "cursor-not-allowed text-zinc-500"
            : "cursor-pointer text-zinc-100"
        } ${option === activeOption ? "bg-zinc-800 outline-2 -outline-offset-2 outline-indigo-400" : ""}`}
      >
        <span className="break-words">{option.label}</span>
        {option.note && (
          <span className="text-sm text-muted">{option.note}</span>
        )}
      </li>
    );
  }
}
