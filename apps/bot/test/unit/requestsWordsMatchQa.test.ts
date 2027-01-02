// QA for E6.4: Discord's decision lines are the site's Requests page words. Goes in apps/bot/test/unit/.
import { describe, expect, it } from "vitest";
import { text } from "../../../web/client/src/text.js";
import { REQ_LIST_TEXT as bot } from "../../src/lib/requestsView.js";

const site = text.requests;

describe("Discord's decision lines say what the site's Requests page says", () => {
  it("place", () => {
    expect(bot.place).toEqual(site.place);
  });
  it("the result lines", () => {
    for (const ghost of [true, false]) {
      for (const team of ["Main Raid", null]) for (const review of ["R", null]) expect(bot.approved("M H", "Trial", team, review, ghost)).toBe(site.approved("M H", "Trial", team, review, ghost));
      for (const now of [true, false]) expect(bot.declined("M H", now, ghost)).toBe(site.declined("M H", now, ghost));
    }
  });
});
