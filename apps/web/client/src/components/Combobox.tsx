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
}: {
  label: string;
  /** The placeholder is the current choice, so it reads as a value, not a hint. */
  strongPlaceholder?: boolean;
  placeholder?: string;
  options: ComboOption[];
  onPick: (option: ComboOption) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return options;
    return options.filter((o) => `${o.label} ${o.keywords ?? ""}`.toLocaleLowerCase().includes(q));
  }, [options, query]);
  const activeOption = open ? shown[Math.min(active, shown.length - 1)] : undefined;

  const pick = (option: ComboOption | undefined) => {
    if (!option || option.disabled) return;
    onPick(option);
    setQuery("");
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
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
      <label htmlFor={`${id}-input`} className="text-sm font-medium text-zinc-300">
        {label}
      </label>
      <input
        ref={input}
        id={`${id}-input`}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={activeOption ? `${id}-${activeOption.id}` : undefined}
        placeholder={placeholder}
        disabled={disabled}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className={`min-h-11 rounded-md border border-zinc-600 bg-zinc-900 px-3 text-zinc-100 ${strongPlaceholder ? "placeholder:text-zinc-100" : "placeholder:text-zinc-500"} disabled:opacity-50`}
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          className="max-h-72 overflow-y-auto rounded-md border border-zinc-700 bg-zinc-900"
        >
          {shown.length === 0 && <li className="px-3 py-3 text-sm text-zinc-400">{text.setup.noMatches}</li>}
          {shown.map((option) => (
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
                option.disabled ? "cursor-not-allowed text-zinc-500" : "cursor-pointer text-zinc-100"
              } ${option === activeOption ? "bg-zinc-800 outline-2 -outline-offset-2 outline-indigo-400" : ""}`}
            >
              <span className="break-words">{option.label}</span>
              {option.note && <span className="text-sm text-zinc-400">{option.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
