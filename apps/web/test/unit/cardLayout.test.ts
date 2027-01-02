// The fluid layout's rules (the owner, 2027-01-02): equal cards filling the row.
import { describe, expect, it } from "vitest";
import { cardNeed, cardsPerRow, cardWidth, groupCols } from "../../client/src/lineup/cardLayout.js";
import { fitLevel, levelOnCard, specAt } from "../../client/src/lineup/nameFit.js";

/** The card area at each window size the design draws: the window less the Bench, gaps and the page's edges. */
const AREA = { 840: 516, 1024: 700, 1280: 946, 1440: 1106, 2271: 1652, 3440: 2615 };

describe("cards per row", () => {
  it("puts two 10s or 20s on a row from 1280 px, one at 1024 and 840", () => {
    for (const groups of [2, 4]) {
      expect(cardsPerRow(2, groups, AREA[2271])).toBe(2);
      expect(cardsPerRow(2, groups, AREA[1440])).toBe(2);
      expect(cardsPerRow(2, groups, AREA[1280])).toBe(2);
      expect(cardsPerRow(2, groups, AREA[1024])).toBe(1);
      expect(cardsPerRow(2, groups, AREA[840])).toBe(1);
    }
  });
  it("always keeps a 40 alone", () => {
    for (const w of Object.values(AREA)) expect(cardsPerRow(1, 8, w)).toBe(1);
  });
  it("gives a lone 10 half the row and a lone 20 all of it", () => {
    expect(cardsPerRow(1, 2, AREA[2271])).toBe(2);
    expect(cardsPerRow(1, 4, AREA[2271])).toBe(1);
  });
  it("leaves no holes in the last row where it can, else the fewest, more columns winning a tie", () => {
    // Four 10s: 4 across at 3440, 2 × 2 where three would fit (3 + 1 leaves two holes).
    expect(cardsPerRow(4, 2, AREA[3440])).toBe(4);
    expect(cardsPerRow(4, 2, 1400)).toBe(2);
    // Three 10s where three fit: one row.
    expect(cardsPerRow(3, 2, 1400)).toBe(3);
    // Five 10s where four fit: 3 + 2 and 4 + 1 both leave... 3 + 2 has one hole, 4 + 1 three.
    expect(cardsPerRow(5, 2, AREA[3440])).toBe(5);
    expect(cardsPerRow(5, 2, 1850)).toBe(3);
    // Three 10s where only two fit: 2 + 1, never one a row.
    expect(cardsPerRow(3, 2, AREA[1280])).toBe(2);
  });
  it("never makes a card narrower than two group columns", () => {
    for (const count of [1, 2, 3, 4, 5, 6])
      for (let w = cardNeed(2); w <= 4000; w += 37) {
        const per = cardsPerRow(count, 2, w);
        expect(cardWidth(w, per)).toBeGreaterThanOrEqual(cardNeed(2));
      }
  });
});

describe("group columns inside a card", () => {
  it("is 8, 4 or 2, the most that fit, and a 20 sharing its row stays at 2", () => {
    expect(groupCols(8, AREA[3440], 1)).toBe(8);
    expect(groupCols(8, AREA[2271], 1)).toBe(4);
    expect(groupCols(8, AREA[1280], 1)).toBe(4);
    expect(groupCols(8, AREA[840], 1)).toBe(2);
    expect(groupCols(4, AREA[2271], 1)).toBe(4);
    expect(groupCols(4, cardWidth(AREA[3440], 2), 2)).toBe(2);
    expect(groupCols(2, AREA[3440], 1)).toBe(2);
  });
});

describe("names on plates", () => {
  const w = { full: 120, first: 50, spec: 70, short: 30, mark: 19 };
  it("drops the last name, then shortens the spec, then the rank mark, then the spec", () => {
    expect(fitLevel(w, 210)).toBe(0);
    expect(fitLevel(w, 209)).toBe(1);
    expect(fitLevel(w, 140)).toBe(1);
    expect(fitLevel(w, 139)).toBe(2);
    expect(fitLevel(w, 100)).toBe(2);
    expect(fitLevel(w, 99)).toBe(3);
    expect(fitLevel(w, 81)).toBe(3);
    expect(fitLevel(w, 80)).toBe(4);
    expect(fitLevel(w, 10)).toBe(4);
  });
  it("keeps words that aren't a spec (Called out), at the rank mark's step at most", () => {
    expect(fitLevel(w, 79, false)).toBe(3);
    expect(fitLevel(w, 10, false)).toBe(3);
  });
  it("shows last names on a card only where every plate there fits them; the rest is each plate's own", () => {
    expect(levelOnCard(0, true)).toBe(0);
    expect(levelOnCard(0, false)).toBe(1);
    expect(levelOnCard(2, false)).toBe(2);
    expect(levelOnCard(3, true)).toBe(3);
    expect(levelOnCard(0, undefined)).toBe(0);
  });
  it("shortens Feral always, and the rest only from level 2", () => {
    const short = { "Feral (bear)": "Bear", Restoration: "Resto" };
    expect(specAt("Feral (bear)", 0, short)).toBe("Bear");
    expect(specAt("Restoration", 1, short)).toBe("Restoration");
    expect(specAt("Restoration", 2, short)).toBe("Resto");
    expect(specAt("Arms", 2, short)).toBe("Arms");
  });
});
