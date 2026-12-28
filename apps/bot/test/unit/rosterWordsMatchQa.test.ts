// QA for E6.2: the bot's roster lines are the site's, for the same inputs.
// Goes in apps/bot/test/unit/. The bot module and its export names are a
// guess (apps/bot/src/lib/rosterView.ts); rename to the build's, keep the cases.
import { describe, expect, it } from "vitest";
import * as site from "../../../web/client/src/roster/wording.js";
import * as bot from "../../src/lib/rosterView.js";

const COUNTS = [
  { raiders: 34, trials: 5, freelancers: 3 },
  { raiders: 1, trials: 1, freelancers: 1 },
  { raiders: 8, trials: 0, freelancers: 4 },
  { raiders: 0, trials: 2, freelancers: 0 },
  { raiders: 0, trials: 0, freelancers: 0 },
];

describe("the bot says what the site says", () => {
  it.each(COUNTS)("summary %j", (c) => expect(bot.summaryLine(c, "Main Raid")).toBe(site.summaryLine(c, "Main Raid")));

  it.each([
    [["TANK", "HEALER", "DAMAGE", "DAMAGE"]],
    [["TANK"]],
    [[]],
    [["HEALER", null, "DAMAGE"]],
  ] as const)("roles %j", (roles) => expect(bot.rolesLine([...roles])).toBe(site.rolesLine([...roles])));

  const start = new Date("2026-12-01T12:00:00Z");
  it.each([0, 6, 7, 27, -1])("Trial week on day %i", (d) => {
    const now = new Date(start.getTime() + d * 86_400_000);
    expect(bot.trialWeek(start, now)).toBe(site.trialWeek(start, now));
  });

  it.each([false, true])("alt line, fullMain %s", (fullMain) => {
    const alt = { firstName: "Shieldy", lastName: "Shieldheart" };
    const main = { firstName: "Mirabel", lastName: "Dawnfeather" };
    expect(bot.altLine(alt, main, { className: "Warrior", fullMain })).toBe(site.altLine(alt, main, { className: "Warrior", fullMain }));
  });
});
