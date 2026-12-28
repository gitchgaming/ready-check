// QA for E6.4: the list's words are the site's Requests page words. Goes in apps/bot/test/unit/.
import { describe, expect, it } from "vitest";
import { text } from "../../../web/client/src/text.js";
import { REQ_LIST_TEXT as bot } from "../../src/lib/requestsView.js";

const site = text.requests;

describe("Discord's request list says what the site's Requests page says", () => {
  it.each(["officersOnly", "testRaider", "mainMark", "openPost", "ownRequest"] as const)("%s", (k) => {
    expect(bot[k]).toBe(site[k]);
  });
  it("wants and place", () => {
    expect(bot.wants).toEqual(site.wants);
    expect(bot.place).toEqual(site.place);
  });
  it("count, who, approve and decline", () => {
    for (const n of [0, 1, 7, 200]) expect(bot.count(n)).toBe(site.count(n));
    for (const u of ["kael", null]) expect(bot.who("Kael", u)).toBe(site.who("Kael", u));
    expect(bot.approve("Maelis")).toBe(site.approve("Maelis"));
    expect(bot.decline("Maelis")).toBe(site.decline("Maelis"));
  });
  it("the result lines", () => {
    for (const ghost of [true, false]) {
      for (const team of ["Main Raid", null]) for (const review of ["R", null]) expect(bot.approved("M H", "Trial", team, review, ghost)).toBe(site.approved("M H", "Trial", team, review, ghost));
      for (const now of [true, false]) expect(bot.declined("M H", now, ghost)).toBe(site.declined("M H", now, ghost));
    }
  });
  it("the no-officer-channel line starts as the site's", () => {
    expect(bot.noOfficerChannel.startsWith(site.noOfficerChannel)).toBe(true);
  });
});
