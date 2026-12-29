import { useEffect, useState } from "react";
import { secondaryClass } from "../App.js";
import { text } from "../text.js";
import { CLASS_ROW } from "./classColors.js";

// The Class colors toggle on every list of players: role colors by default,
// remembered per device and shared across pages (and open tabs). A plain
// secondary button that names the mode it switches to, never highlighted.

const KEY = "rc-row-colors";
const EVENT = "rc-row-colors";

const read = (): boolean => {
  try {
    return window.localStorage.getItem(KEY) === "class";
  } catch {
    return false;
  }
};

export function useClassColors(): [boolean, () => void] {
  const [on, setOn] = useState(read);
  useEffect(() => {
    const sync = () => setOn(read());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const toggle = () => {
    try {
      window.localStorage.setItem(KEY, read() ? "role" : "class");
    } catch {
      // Private browsing: it still switches for this page.
    }
    window.dispatchEvent(new Event(EVENT));
    setOn((v) => !v);
  };
  return [on, toggle];
}

/** A row's tint: its class's stripe and tint in class mode, else the role tint it was given. */
export const rowTint = (classMode: boolean, wowClass: string | null | undefined, roleTint: string) =>
  classMode && wowClass && CLASS_ROW[wowClass] ? CLASS_ROW[wowClass] : roleTint;

export function ClassColorsButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`${secondaryClass} min-h-11 gap-2 text-sm`} onClick={onToggle}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.2-4-7.6-9-7.6z" />
        <circle cx="7.5" cy="11" r="1.2" fill="currentColor" />
        <circle cx="10" cy="7" r="1.2" fill="currentColor" />
        <circle cx="15" cy="7.5" r="1.2" fill="currentColor" />
      </svg>
      {on ? text.classColors.role : text.classColors.class}
    </button>
  );
}
