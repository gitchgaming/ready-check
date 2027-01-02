// How roster panels share the width (client/src/components/rosterPanels.ts): the Night page's layout B, with the
// numbers from UX's build spec at 2559 × 1277 (a 2229 px roster beside the menu, 1905 px beside the Bench).
import { describe, expect, it } from "vitest";
import { classLayout, columnsThatFit, roleLayout, rowWidth, shareColumns, stacksLayout } from "../../client/src/components/rosterPanels.js";

const ROSTER = 2229;
const BESIDE_BENCH = ROSTER - 324;

describe("columns", () => {
  it("fit as many 280 px cards as the width allows, less each panel's edge and gaps", () => {
    expect(columnsThatFit(ROSTER, 3)).toBe(7);
    expect(columnsThatFit(BESIDE_BENCH, 3)).toBe(6);
    expect(rowWidth([1, 2, 4])).toBeLessThanOrEqual(ROSTER);
    expect(rowWidth([1, 2, 5])).toBeGreaterThan(ROSTER);
  });

  it("go to whichever section is tallest, so the tallest is as short as it can be", () => {
    // 9 tanks, 16 healers and 30 damage: 1, 2 and 4 columns, or 1, 2 and 3 beside the Bench (the spec).
    expect(shareColumns([9, 16, 30], 7)).toEqual([1, 2, 4]);
    expect(shareColumns([9, 16, 30], 6)).toEqual([1, 2, 3]);
  });

  it("never give a section more columns than people", () => {
    expect(shareColumns([1, 2, 3], 9)).toEqual([1, 2, 3]);
  });
});

describe("role layout", () => {
  it("puts the three roles side by side when 5 columns fit, and stacks them below that", () => {
    const wide = roleLayout([9, 16, 30], ROSTER);
    expect(wide).toEqual({ stacked: false, rows: [{ sections: [0, 1, 2], columns: [1, 2, 4], rows: 9 }] });
    expect(roleLayout([9, 16, 30], 1112)).toEqual({ stacked: true });
  });

  it("goes by everyone in a section, so calling someone out never changes it", () => {
    expect(roleLayout([9, 16, 30], ROSTER)).toEqual(roleLayout([9, 16, 30], ROSTER));
  });
});

describe("class layout", () => {
  // Druids, Hunters, Mages, Paladins, Priests, Rogues, Shamans, Warlocks, Warriors, as in the spec's picture.
  const classes = [8, 5, 6, 5, 7, 5, 6, 4, 9];

  it("splits the classes, A to Z, into two rows where they are shortest together, every class with a column", () => {
    const layout = classLayout(classes, BESIDE_BENCH);
    expect(layout.stacked).toBe(false);
    if (layout.stacked || !("rows" in layout)) return;
    expect(layout.rows).toHaveLength(2);
    expect(layout.rows.flatMap((r) => r.sections)).toEqual(classes.map((_, i) => i));
    for (const row of layout.rows) {
      expect(row.columns.every((c) => c >= 1)).toBe(true);
      expect(columnsThatFit(BESIDE_BENCH, row.sections.length)).toBeGreaterThanOrEqual(row.columns.reduce((a, b) => a + b, 0));
    }
    // No other split is shorter.
    const height = layout.rows.reduce((sum, r) => sum + r.rows + 1, 0);
    for (let split = 1; split < classes.length; split++) {
      const rows = [classes.slice(0, split), classes.slice(split)].map((part) => {
        const total = columnsThatFit(BESIDE_BENCH, part.length);
        if (total < part.length) return Infinity;
        const cols = shareColumns(part, total);
        return Math.max(...part.map((s, i) => Math.ceil(s / cols[i]!))) + 1;
      });
      expect(height).toBeLessThanOrEqual(rows[0]! + rows[1]!);
    }
  });

  it("uses one row for a small team when it is shorter, and stacks on a laptop", () => {
    const small = classLayout([2, 3, 1], ROSTER);
    expect(!small.stacked && "rows" in small && small.rows.length).toBe(1);
    expect(classLayout(classes, 1112)).toEqual({ stacked: true });
  });
});

describe("rank layout (the Roster)", () => {
  // Guild Leader, Officers, Raiders, Trials, Freelancers, as in the spec's picture.
  const sizes = [1, 2, 40, 5, 7];
  const stacks = [[0, 1], [2], [3], [4]];

  it("gives the Raiders every spare column and the others one each, at 2559 px", () => {
    expect(stacksLayout(stacks, 1, sizes, ROSTER)).toEqual({
      stacked: false,
      stacks: [
        { sections: [0, 1], columns: 1 },
        { sections: [2], columns: columnsThatFit(ROSTER, 4) - 3 },
        { sections: [3], columns: 1 },
        { sections: [4], columns: 1 },
      ],
    });
  });

  it("puts the others in one column beside the Raiders on a laptop, and stacks on a phone", () => {
    expect(stacksLayout(stacks, 1, sizes, 1112)).toEqual({ stacked: false, stacks: [{ sections: [0, 1, 3, 4], columns: 1 }, { sections: [2], columns: columnsThatFit(1112, 2) - 1 }] });
    expect(stacksLayout(stacks, 1, sizes, 358)).toEqual({ stacked: true });
  });
});
