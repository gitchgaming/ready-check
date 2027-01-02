import type { AnyRouter } from "@tanstack/react-router";

// Back returns to where the page was. The router's own scroll restoration
// runs as the page mounts, while it's still short and loading, so this waits
// for it to grow: up to WAIT_MS, and never once the person scrolls or presses.

const WAIT_MS = 3000;
const INPUTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

export function keepPlace(router: AnyRouter): void {
  const places = new Map<string, number>();
  const keyOf = (location: { href: string; state: { __TSR_key?: string } }) => location.state.__TSR_key ?? location.href;
  let stop = () => {};
  router.subscribe("onBeforeLoad", ({ fromLocation }) => {
    stop();
    if (fromLocation) places.set(keyOf(fromLocation), window.scrollY);
  });
  router.subscribe("onRendered", ({ toLocation }) => {
    stop();
    const place = places.get(keyOf(toLocation));
    if (!place) return;
    const grew = new ResizeObserver(() => {
      window.scrollTo(0, place);
      if (Math.abs(window.scrollY - place) < 1) stop();
    });
    const timer = setTimeout(() => stop(), WAIT_MS);
    const end = () => {
      grew.disconnect();
      clearTimeout(timer);
      for (const input of INPUTS) window.removeEventListener(input, end);
    };
    stop = end;
    for (const input of INPUTS) window.addEventListener(input, end, { passive: true });
    grew.observe(document.body);
  });
}
