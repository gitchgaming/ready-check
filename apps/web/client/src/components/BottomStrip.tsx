import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// A strip along the foot of a page that opens a drawer above it (the Roster's
// quick look, UX's drawer spec; the same kind as the Lineup page's buffs
// strip, which can move onto it once both are merged). Closed it's just the
// strip; half and full are as tall as their content, up to about 55% of the
// page (62% on a phone) and the top of the page, scrolling inside past that.
// The height is measured, so it slides between levels and between people over
// 300 ms (none under Reduce Motion). The page keeps room below its last row as
// tall as the strip at closed and half (`StripSpace`), so nothing is ever stuck
// under it.

export type StripLevel = "closed" | "half" | "full";

export function BottomStrip({ label, level, phone, head, children }: { label: string; level: StripLevel; phone: boolean; head: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  // Closed, the drawer's content goes once it has slid away, so nothing hidden stays on the page.
  const [drawn, setDrawn] = useState(level !== "closed");
  useEffect(() => {
    if (level !== "closed") return setDrawn(true);
    const timer = setTimeout(() => setDrawn(false), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300);
    return () => clearTimeout(timer);
  }, [level]);
  // Where it sits and how tall the drawer is, set through CSSOM (the security policy allows no style attributes).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const place = () => {
      const side = document.querySelector<HTMLElement>("[data-side-menu]");
      const bar = document.querySelector<HTMLElement>("[data-tab-bar]");
      const header = document.querySelector<HTMLElement>("body header");
      // A hidden menu or tab bar measures 0 (offsetParent can't tell: the tab bar is fixed, so it has none).
      const sideBox = side?.getBoundingClientRect();
      const sideRight = sideBox && sideBox.width > 0 ? Math.round(sideBox.right) : 0;
      const barH = Math.round(bar?.getBoundingClientRect().height ?? 0);
      const headH = Math.round(top.current?.getBoundingClientRect().height ?? 56);
      const topEdge = Math.round(header?.getBoundingClientRect().bottom ?? 64);
      const cap = level === "half" ? Math.round(innerHeight * (phone ? 0.62 : 0.55)) - headH : level === "full" ? innerHeight - topEdge - headH - barH : 0;
      const wanted = Math.ceil(inner.current?.getBoundingClientRect().height ?? 0);
      const height = level === "closed" ? 0 : Math.max(0, Math.min(wanted, cap));
      el.style.setProperty("--strip-left", `${sideRight}px`);
      el.style.setProperty("--strip-bottom", `${barH}px`);
      body.current?.style.setProperty("--strip-body", `${height}px`);
      // Room under the page for the strip as it is closed or halfway; all the way covers the page anyway.
      // The tab bar too: the page's own bottom padding is for it, and a card must reach past the bar and the strip.
      if (level !== "full") root.style.setProperty("--strip-space", `${headH + height + barH + 16}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    if (inner.current) watch.observe(inner.current);
    window.addEventListener("resize", place);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [phone, level, drawn]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => {
      cancelAnimationFrame(frame);
      document.documentElement.style.removeProperty("--strip-space");
    };
  }, []);
  return (
    <section
      ref={box}
      aria-label={label}
      data-level={level}
      data-phone={phone ? "" : undefined}
      data-ready={ready ? "" : undefined}
      className="bottom-strip fixed right-0 z-[19] flex flex-col border-t border-line-strong bg-surface shadow-[0_-8px_24px_rgba(0,0,0,0.45)]"
    >
      <div ref={top}>{head}</div>
      <div ref={body} className="bottom-strip-body" inert={level === "closed"}>
        <div ref={inner}>{drawn && children}</div>
      </div>
    </section>
  );
}

/** Room at the foot of the page for the strip, so the last row can be scrolled up out from under it. */
export function StripSpace() {
  return <div aria-hidden="true" className="strip-space shrink-0" />;
}
