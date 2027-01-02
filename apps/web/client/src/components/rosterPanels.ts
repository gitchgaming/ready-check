// How a roster's panels share the width (the night page's layout B, owner and
// UX, 2027-01-01; the Roster page is to reuse it): sections side by side, each
// given columns of cards, read down each column, then the next. Pure, so the
// numbers are tested without a browser.

/** A card is never narrower than this or wider than CARD_MAX (px). */
export const CARD_MIN = 280;
export const CARD_MAX = 340;
/** The gap between cards, and between panels (px). */
export const CARD_GAP = 8;
export const PANEL_GAP = 12;
/** A panel's own padding and border, left and right together (px). */
export const PANEL_EDGE = 26;
/** Fewer card columns than this fit, and the panels stack full width instead (a laptop). */
export const MIN_SIDE_BY_SIDE = 5;
/** The most columns a panel can be given: the CSS has classes up to here. */
export const MAX_PANEL_COLUMNS = 12;

/** The width a row of panels needs, for their column counts. */
export const rowWidth = (columns: number[]): number =>
  columns.reduce((sum, c) => sum + c * CARD_MIN + (c - 1) * CARD_GAP + PANEL_EDGE, 0) + Math.max(0, columns.length - 1) * PANEL_GAP;

/** How many card columns fit in `width` when they're shared by `panels` panels (each has at least one). */
export function columnsThatFit(width: number, panels: number): number {
  if (panels <= 0) return 0;
  // Each column costs a card and a gap; each panel gives one gap back and adds its edge, and panels have gaps between.
  const room = width - panels * (PANEL_EDGE - CARD_GAP) - (panels - 1) * PANEL_GAP;
  return Math.max(0, Math.floor(room / (CARD_MIN + CARD_GAP)));
}

/** A section's height in rows of cards, for its size and columns. */
export const rowsOf = (size: number, columns: number) => (size === 0 ? 1 : Math.ceil(size / Math.max(1, columns)));

/**
 * Shares `total` columns among sections of these sizes so the tallest is as short as it can be: one each, then each
 * spare column goes to whichever is tallest then (the bigger one on a tie, then the first). A section never gets more
 * columns than people, so spare columns can go unused. Sizes count everyone in a section, in or out, so pressing
 * In / Out never resizes a panel.
 */
export function shareColumns(sizes: number[], total: number, least = 1): number[] {
  // With room for `least` each, every section starts there (as many as it has people for).
  const start = total >= sizes.length * least ? least : 1;
  const columns = sizes.map((n) => Math.max(1, Math.min(start, n, MAX_PANEL_COLUMNS)));
  for (let spare = total - columns.reduce((a, b) => a + b, 0); spare > 0; spare--) {
    let best = -1;
    for (let i = 0; i < sizes.length; i++) {
      if (columns[i]! >= Math.min(sizes[i]!, MAX_PANEL_COLUMNS)) continue;
      if (best < 0) {
        best = i;
        continue;
      }
      const [h, hb] = [rowsOf(sizes[i]!, columns[i]!), rowsOf(sizes[best]!, columns[best]!)];
      if (h > hb || (h === hb && sizes[i]! > sizes[best]!)) best = i;
    }
    if (best < 0) break;
    columns[best]!++;
  }
  return columns;
}

export type PanelRow = { sections: number[]; columns: number[]; rows: number };
/** A column of panels one under another (the Roster's Guild Leader and Officers), with the columns they share. */
export type PanelStack = { sections: number[]; columns: number };
export type PanelLayout = { stacked: true } | { stacked: false; rows: PanelRow[] } | { stacked: false; stacks: PanelStack[] };

/**
 * Role grouping: the sections in one row, sharing what fits in `width`; stacked below `least` columns (the night
 * page's 5; the Roster keeps its roles side by side down to one column each).
 */
export function roleLayout(sizes: number[], width: number, least = MIN_SIDE_BY_SIDE): PanelLayout {
  const total = columnsThatFit(width, sizes.length);
  if (total < Math.max(least, sizes.length)) return { stacked: true };
  const columns = shareColumns(sizes, total);
  return { stacked: false, rows: [{ sections: sizes.map((_, i) => i), columns, rows: Math.max(...sizes.map((s, i) => rowsOf(s, columns[i]!))) }] };
}

/**
 * Class grouping: one panel per class, in order (A to Z), across and then down in two rows, split where the two rows
 * together are shortest; a row's spare columns go as in `shareColumns`. One row instead, when every class fits in
 * it and that is shorter still (a small team). Each row counts its heading as one more row of cards.
 */
export function classLayout(sizes: number[], width: number): PanelLayout {
  if (sizes.length === 0) return { stacked: false, rows: [] };
  if (columnsThatFit(width, 1) < MIN_SIDE_BY_SIDE) return { stacked: true };
  const row = (from: number, to: number): PanelRow | null => {
    const part = sizes.slice(from, to);
    const total = columnsThatFit(width, part.length);
    if (total < part.length) return null;
    const columns = shareColumns(part, total);
    return { sections: part.map((_, i) => from + i), columns, rows: Math.max(...part.map((s, i) => rowsOf(s, columns[i]!))) };
  };
  let best: PanelRow[] | null = null;
  let bestHeight = Infinity;
  const consider = (rows: (PanelRow | null)[]) => {
    if (rows.some((r) => r === null)) return;
    const height = (rows as PanelRow[]).reduce((sum, r) => sum + r.rows + 1, 0);
    if (height < bestHeight) {
      best = rows as PanelRow[];
      bestHeight = height;
    }
  };
  consider([row(0, sizes.length)]);
  for (let split = 1; split < sizes.length; split++) consider([row(0, split), row(split, sizes.length)]);
  return best ? { stacked: false, rows: best } : { stacked: true };
}

/**
 * Stacks of panels side by side (the Roster's Rank, UX 2027-01-01): every stack one column, and `grow`'s stack (the
 * Raiders) every spare one. Too narrow for that, the other stacks become one column beside `grow`'s (a laptop); too
 * narrow for even two columns, everything stacks. Empty stacks should be left out by the caller.
 */
export function stacksLayout(stacks: number[][], grow: number, sizes: number[], width: number): PanelLayout {
  const growSize = (stacks[grow] ?? []).reduce((sum, i) => sum + sizes[i]!, 0);
  const spread = (list: number[][], at: number): PanelLayout | null => {
    const total = columnsThatFit(width, list.length);
    if (total < Math.max(list.length, list.length === 1 ? 1 : MIN_SIDE_BY_SIDE)) return null;
    const extra = Math.max(0, Math.min(total - list.length, Math.min(growSize, MAX_PANEL_COLUMNS) - 1));
    return { stacked: false, stacks: list.map((sections, i) => ({ sections, columns: i === at ? 1 + extra : 1 })) };
  };
  const wide = spread(stacks, grow);
  if (wide) return wide;
  if (stacks.length < 2 || grow < 0 || grow >= stacks.length) return { stacked: true };
  // A laptop: the others in one column at the left, then the Raiders in the rest.
  const others = stacks.filter((_, i) => i !== grow).flat();
  const total = columnsThatFit(width, 2);
  if (total < 2) return { stacked: true };
  return { stacked: false, stacks: [{ sections: others, columns: 1 }, { sections: stacks[grow]!, columns: Math.max(1, Math.min(total - 1, Math.min(growSize, MAX_PANEL_COLUMNS))) }] };
}
