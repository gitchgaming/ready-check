import { describe, expect, it } from "vitest";
import { bar } from "../../src/lib/schedulePosts.js";

// The schedule post's bar is out of the night's spots (40 on every Mandatory
// night), not out of the team's size, which showed 2 of 40 as full.

describe("the schedule post's bar", () => {
  it.each([
    [2, 0, "🟩⬛⬛⬛⬛⬛⬛⬛⬛⬛"],
    [20, 0, "🟩🟩🟩🟩🟩⬛⬛⬛⬛⬛"],
    [30, 9, "🟩🟩🟩🟩🟩🟩🟩🟨🟨⬛"],
    [39, 0, "🟩🟩🟩🟩🟩🟩🟩🟩🟩⬛"],
    [39, 1, "🟩🟩🟩🟩🟩🟩🟩🟩🟩🟨"],
    [40, 0, "🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩"],
    [42, 12, "🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩"],
    [0, 3, "🟨⬛⬛⬛⬛⬛⬛⬛⬛⬛"],
    [0, 0, "⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛"],
  ])("%i in and %i called out of 40", (inn, out, drawn) => {
    expect(bar(inn, out, 40)).toBe(drawn);
  });
});
