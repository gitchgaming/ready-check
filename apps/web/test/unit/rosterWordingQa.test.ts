// QA for E6.1 (page wording, unit). Goes in apps/web/test/unit/. The module
// and function names are a guess (client/src/roster/wording.ts); rename to
// whatever the build uses, but keep every case.
import { describe, expect, it } from "vitest";
import { altLine, summaryLine, trialWeek } from "../../client/src/roster/wording.js";

describe("summary line", () => {
  it.each([
    [{ raiders: 34, trials: 5, freelancers: 3 }, "34 Raiders · 5 Trials · 3 guild Freelancers"],
    [{ raiders: 1, trials: 1, freelancers: 1 }, "1 Raider · 1 Trial · 1 guild Freelancer"],
    [{ raiders: 8, trials: 0, freelancers: 4 }, "8 Raiders · 4 guild Freelancers"],
    [{ raiders: 0, trials: 2, freelancers: 0 }, "2 Trials"],
    [{ raiders: 0, trials: 0, freelancers: 0 }, "No one on Main Raid yet."],
  ])("%j", (counts, line) => expect(summaryLine(counts, "Main Raid")).toBe(line));
});

describe("Trial, week N: whole weeks since the place started, plus 1", () => {
  const start = new Date("2026-12-01T12:00:00Z");
  const day = (n: number) => new Date(start.getTime() + n * 86_400_000);
  it.each([[0, 1], [6, 1], [7, 2], [13, 2], [14, 3], [27, 4], [28, 5]])("day %i is week %i", (d, week) => {
    expect(trialWeek(start, day(d))).toBe(`Trial, week ${week}`);
  });
  it("a minute before 7 days is still week 1", () => {
    expect(trialWeek(start, new Date(day(7).getTime() - 60_000))).toBe("Trial, week 1");
  });
  it("a start a little in the future (clock skew) reads week 1, never 0 or negative", () => {
    expect(trialWeek(start, new Date(start.getTime() - 60_000))).toBe("Trial, week 1");
  });
});

describe("alt line", () => {
  it("uses the alt's full name and the main's first name", () => {
    expect(altLine({ firstName: "Shieldy", lastName: "Shieldheart" }, { firstName: "Thalorindale", lastName: "Brightwind" })).toBe("Shieldy Shieldheart, alt of Thalorindale");
  });
});
