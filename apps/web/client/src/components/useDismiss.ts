import { useEffect, useRef, type RefObject } from "react";

/** While `open`, Escape or a press outside `inside` closes it; after Escape, focus goes back to `button`. */
export function useDismiss(open: boolean, close: () => void, inside: RefObject<HTMLElement | null>, button: RefObject<HTMLButtonElement | null>) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const onEvent = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !inside.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) {
        latest.current();
        if (e instanceof KeyboardEvent) button.current?.focus();
      }
    };
    document.addEventListener("keydown", onEvent);
    document.addEventListener("pointerdown", onEvent);
    return () => {
      document.removeEventListener("keydown", onEvent);
      document.removeEventListener("pointerdown", onEvent);
    };
  }, [open, inside, button]);
}
