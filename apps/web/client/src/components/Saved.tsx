import { useEffect, useRef, useState } from "react";
import { text } from "../text.js";

// UX's Undo rule (2026-12-30): a change that's easy to put back has no Undo.
// The control is the confirmation, with a brief "Saved ✓" beside its
// group's heading and the words for screen readers; the toasts that stay
// close by themselves.

/** "Saved ✓" for about two seconds whenever `when` changes to a new value (aria-hidden: screen readers hear the change's words). It appears at once and only fades out, so it's never shown half-faded. */
export function SavedFlash({ when }: { when: unknown }) {
  const [shown, setShown] = useState<unknown>();
  useEffect(() => {
    if (!when) return;
    setShown(when);
    const timer = setTimeout(() => setShown(undefined), 2000);
    return () => clearTimeout(timer);
  }, [when]);
  return (
    <span aria-hidden="true" className={`text-sm font-normal text-muted ${shown !== undefined && shown === when ? "opacity-100" : "opacity-0 transition-opacity duration-500"}`}>
      {text.setup.savedMark}
    </span>
  );
}

/** Closes a toast after 8 seconds, paused while it's hovered or holds focus (UX). Spread the handlers on the toast. */
export function useAutoClose(toast: unknown, onClose: () => void, ms = 8000) {
  const [held, setHeld] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!toast || held) return;
    const timer = setTimeout(() => close.current(), ms);
    return () => clearTimeout(timer);
  }, [toast, held, ms]);
  return {
    onMouseEnter: () => setHeld(true),
    onMouseLeave: () => setHeld(false),
    onFocus: () => setHeld(true),
    onBlur: () => setHeld(false),
  };
}

/** A change that failed, said under its control rather than in a toast (UX, 2026-12-30). */
export function InlineProblem({ words }: { words: string | undefined }) {
  if (!words) return null;
  return (
    <p role="alert" className="text-sm text-red-300">
      {words}
    </p>
  );
}
