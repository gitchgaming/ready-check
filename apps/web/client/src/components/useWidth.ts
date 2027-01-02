import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The width of an element, kept up to date (0 until it's drawn). */
export function useWidth<E extends HTMLElement>(): [RefObject<E | null>, number] {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const watch = new ResizeObserver((entries) => setWidth(entries[0]!.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}
