// How a tab's raid cards share the row (the fluid layout, the owner, 2027-01-02):
// every card the same width, together filling the row, each group column at
// least GROUP_MIN wide. Pure, so the rules have their own tests.

/** A group column's narrowest, in px: the longest first name still fits whole at 13 px. */
export const GROUP_MIN = 203;
/** Between group columns inside a card. */
export const GROUP_GAP = 6;
/** A card's padding and border, both sides. */
export const CARD_EDGE = 22;
/** Between cards. */
export const CARD_GAP = 10;

/** The narrowest card that holds this many group columns. */
export const cardNeed = (cols: number) => cols * GROUP_MIN + (cols - 1) * GROUP_GAP + CARD_EDGE;

/**
 * Cards per row. A 40 is always alone. A lone 10 takes half the row, a lone 20
 * all of it. Otherwise the most that fit with no holes in the last row, else
 * the fewest holes, more columns winning a tie.
 */
export function cardsPerRow(count: number, groups: number, width: number): number {
  const most = Math.max(1, Math.floor((width + CARD_GAP) / (cardNeed(2) + CARD_GAP)));
  if (groups >= 8 || most === 1) return 1;
  if (count <= 1) return groups <= 2 ? Math.min(2, most) : 1;
  const holes = (n: number) => (n - (count % n)) % n;
  let per = 2;
  for (let n = 3; n <= most; n++) if (holes(n) <= holes(per)) per = n;
  return per;
}

/** Each card's width when `per` share a row of `width`. */
export const cardWidth = (width: number, per: number) => Math.floor((width - CARD_GAP * (per - 1)) / per);

/** Group columns inside a card: 8, 4 or 2, the most that fit; a 20 sharing its row stays at 2. */
export function groupCols(groups: number, cardW: number, per: number): number {
  if (groups === 4 && per > 1) return 2;
  return [8, 4, 2].find((c) => c <= groups && cardNeed(c) <= cardW) ?? 2;
}
