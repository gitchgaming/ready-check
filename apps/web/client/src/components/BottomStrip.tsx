import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// A strip along the foot of a page that opens a drawer above it (the Roster's
// quick look, UX's drawer spec; the same kind as the Lineup page's buffs
// strip, which can move onto it once both are merged). Closed it's just the
// strip; half and full are as tall as their content, up to about 55% of the
// page (62% on a phone) and the top of the page, scrolling inside past that.
// The page keeps room below its last row for the strip (`StripSpace`), so
// nothing is ever stuck under it. The level's height changes over 300 ms,
// none under Reduce Motion.

export type StripLevel = "closed" | "half" | "full";

export function BottomStrip({ label, level, phone, head, children }: { label: string; level: StripLevel; phone: boolean; head: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  // Closed, the drawer's content goes once it has slid away, so nothing hidden stays on the page.
  const [drawn, setDrawn] = useState(level !== "closed");
  useEffect(() => {
    if (level !== "closed") return setDrawn(true);
    const timer = setTimeout(() => setDrawn(false), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300);
    return () => clearTimeout(timer);
  }, [level]);
  // Where it sits, set through CSSOM (the security policy allows no style attributes).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const place = () => {
      const side = document.querySelector<HTMLElement>("[data-side-menu]");
      const bar = document.querySelector<HTMLElement>("[data-tab-bar]");
      const header = document.querySelector<HTMLElement>("body header");
      const sideRight = side && side.offsetParent !== null ? Math.round(side.getBoundingClientRect().right) : 0;
      const barH = bar && bar.offsetParent !== null ? Math.round(bar.getBoundingClientRect().height) : 0;
      const headH = Math.round(top.current?.getBoundingClientRect().height ?? 56);
      el.style.setProperty("--strip-left", `${sideRight}px`);
      el.style.setProperty("--strip-bottom", `${barH}px`);
      el.style.setProperty("--strip-head", `${headH}px`);
      el.style.setProperty("--strip-top", `${Math.round(header?.getBoundingClientRect().bottom ?? 64)}px`);
      root.style.setProperty("--strip-space", `${headH + 16}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    window.addEventListener("resize", place);
    const frame = requestAnimationFrame(() => setReady(true));
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
      cancelAnimationFrame(frame);
      root.style.removeProperty("--strip-space");
    };
  }, [phone]);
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
      <div className="bottom-strip-body" inert={level === "closed"}>
        {drawn && children}
      </div>
    </section>
  );
}

/** Room at the foot of the page for the strip, so the last row can be scrolled up out from under it. */
export function StripSpace() {
  return <div aria-hidden="true" className="strip-space shrink-0" />;
}
