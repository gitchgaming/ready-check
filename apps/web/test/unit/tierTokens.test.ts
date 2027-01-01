// The raid cards' Tier 1 tokens (the research doc, Wowhead's Forever data,
// 2027-01-01): every row pinned, every class in exactly one group, and the count.
import { describe, expect, it } from "vitest";
import { SPECS } from "@ready-check/core/specs.js";
import { INSTANCE_CODES } from "@ready-check/core/raidInstances.js";
import { GROUP_CLASSES, RAID_TOKENS, TOKEN_GROUPS, groupOf, tokenCounts, tokenSlots } from "../../client/src/lineup/tierTokens.js";

describe("tier tokens", () => {
  it("has the researched rows", () => {
    expect(GROUP_CLASSES).toEqual({
      HARBINGER: ["WARRIOR", "SHAMAN", "WARLOCK"],
      SENTINEL: ["PALADIN", "ROGUE", "PRIEST"],
      WARDEN: ["HUNTER", "MAGE", "DRUID"],
    });
    expect(RAID_TOKENS).toEqual({ ONY: ["HEAD"], HYJAL: ["SHOULDERS", "CHEST", "FEET"], BARROW: ["HANDS", "LEGS"] });
  });

  it("puts every class in exactly one group", () => {
    for (const c of Object.keys(SPECS)) expect(TOKEN_GROUPS.filter((g) => GROUP_CLASSES[g].includes(c as never))).toHaveLength(1);
    expect(groupOf("MAGE")).toBe("WARDEN");
    expect(groupOf(null)).toBeNull();
  });

  it("covers every raid on offer, each slot once", () => {
    for (const code of INSTANCE_CODES) expect(tokenSlots(code).length).toBeGreaterThan(0);
    const all = Object.values(RAID_TOKENS).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(tokenSlots("MC")).toEqual([]);
  });

  it("counts by class and marks the biggest group, ties included", () => {
    const counts = tokenCounts(["MAGE", "MAGE", "DRUID", "WARRIOR", "PRIEST", "ROGUE", "PALADIN", null]);
    expect(counts.map((c) => [c.group, c.count, c.most])).toEqual([
      ["HARBINGER", 1, false],
      ["SENTINEL", 3, true],
      ["WARDEN", 3, true],
    ]);
    expect(counts[2]!.byClass).toEqual([
      { wowClass: "HUNTER", count: 0 },
      { wowClass: "MAGE", count: 2 },
      { wowClass: "DRUID", count: 1 },
    ]);
    expect(tokenCounts([]).some((c) => c.most)).toBe(false);
  });
});
