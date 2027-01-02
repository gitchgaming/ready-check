// How much of a name and spec a plate shows (the owner, 2027-01-02): full name
// and full spec where they fit; then the last name goes; then the spec
// shortens ("Resto"); then the rank mark goes; then the spec goes, as the
// colour still says the class (UX: a name is never cut). Feral is always Bear or Cat.
// The last-name step is decided per raid card (and for the Bench as one): a
// card shows last names only when every plate on it fits them, so neighbours
// always match. The spec and rank-mark steps are each plate's own.

/** 0 full name · full spec, 1 first name · full spec, 2 first name · short spec, 3 no rank mark, 4 no spec. */
export type FitLevel = 0 | 1 | 2 | 3 | 4;

/** What each piece takes, in px: the text widths and the rank mark with its gap. */
export type FitWidths = { full: number; first: number; spec: number; short: number; mark: number };

/**
 * The first level at which the name, the mark and the spec fit the room; the last one when none does.
 * Words that aren't a spec (Called out, Also in Hyjal 2) never go, so those stop at 3.
 */
export function fitLevel(w: FitWidths, room: number, specMayGo = true): FitLevel {
  const need: readonly number[] = [w.full + w.mark + w.spec, w.first + w.mark + w.spec, w.first + w.mark + w.short, w.first + w.short, ...(specMayGo ? [w.first] : [])];
  // Half a pixel to spare: a name measured to just fit can still round over its box and get an ellipsis (UX, 1280).
  const at = need.findIndex((n) => n <= room - 0.5);
  return (at < 0 ? need.length - 1 : at) as FitLevel;
}

/** The spec as a level shows it: Feral is always short, everything else from level 2. */
export function specAt(spec: string, level: FitLevel, short: Readonly<Record<string, string>>): string {
  if (spec.startsWith("Feral")) return short[spec] ?? spec;
  return level >= 2 ? (short[spec] ?? spec) : spec;
}

/** A plate's level on its card: its own, but never a last name where a neighbour can't show theirs. */
export const levelOnCard = (own: FitLevel, full: boolean | undefined): FitLevel => (full === false && own === 0 ? 1 : own);
