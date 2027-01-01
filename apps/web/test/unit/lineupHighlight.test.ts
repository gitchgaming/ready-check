// The lineup page's one highlight (the owner: only one thing lights people at
// a time; UX, 2027-01-01: the Bench's filter stays when something else is lit).
import { describe, expect, it } from "vitest";
import { badgeLit, lights, pressBench, sameLight, type BenchPick, type Light } from "../../client/src/lineup/highlightRules.js";

const none: BenchPick = { filter: "ALL", cls: null };
const priest = { wowClass: "PRIEST", state: "IN" } as const;
const healing = { specs: ["Holy"], roles: ["HEALER" as const] };
const shadow = { specs: ["Shadow"], roles: ["DAMAGE" as const] };

describe("the lineup highlight", () => {
  it("lights by buff, token group, role and the Bench's filter", () => {
    expect(lights({ kind: "buff", id: "fortitude", n: 1 }, none, priest, shadow)).toBe(true);
    expect(lights({ kind: "token", group: "SENTINEL", n: 1 }, none, priest, shadow)).toBe(true);
    expect(lights({ kind: "token", group: "WARDEN", n: 1 }, none, priest, shadow)).toBe(false);
    expect(lights({ kind: "role", role: "HEALER", n: 1 }, none, priest, healing)).toBe(true);
    expect(lights({ kind: "role", role: "HEALER", n: 1 }, none, priest, shadow)).toBe(false);
    // Healers plus Priest lights the healing Priests.
    const bench: Light = { kind: "bench", n: 1 };
    expect(lights(bench, { filter: "HEALER", cls: "PRIEST" }, priest, healing)).toBe(true);
    expect(lights(bench, { filter: "HEALER", cls: "PRIEST" }, priest, shadow)).toBe(false);
    expect(lights(bench, { filter: "HEALER", cls: "PRIEST" }, { wowClass: "DRUID", state: "IN" }, healing)).toBe(false);
    // Nobody out tonight is lit.
    expect(lights({ kind: "token", group: "SENTINEL", n: 1 }, none, { ...priest, state: "OUT" }, shadow)).toBe(false);
    expect(lights(null, none, priest, shadow)).toBe(false);
  });

  it("knows a light again whenever it was lit", () => {
    expect(sameLight({ kind: "role", role: "TANK", n: 5 }, { kind: "role", role: "TANK" })).toBe(true);
    expect(sameLight({ kind: "role", role: "TANK", n: 5 }, { kind: "role", role: "HEALER" })).toBe(false);
    expect(sameLight({ kind: "buff", id: "kings", n: 5 }, { kind: "token", group: "WARDEN" })).toBe(false);
  });

  it("filters and lights from a Bench pill, and keeps the filter under another light", () => {
    const buff: Light = { kind: "buff", id: "fortitude", n: 1 };
    const one = pressBench(buff, none, { filter: "HEALER" }, 2);
    expect(one).toEqual({ bench: { filter: "HEALER", cls: null }, light: { kind: "bench", n: 2 } });
    const two = pressBench(one.light, one.bench, { cls: "PRIEST" }, 3);
    expect(two).toEqual({ bench: { filter: "HEALER", cls: "PRIEST" }, light: { kind: "bench", n: 3 } });
    // A filled pill turns off; the light stays while something is still filtered.
    const three = pressBench(two.light, two.bench, { filter: "HEALER" }, 4);
    expect(three).toEqual({ bench: { filter: "ALL", cls: "PRIEST" }, light: two.light });
    expect(pressBench(three.light, three.bench, { cls: "PRIEST" }, 5)).toEqual({ bench: none, light: null });
    // With a buff lit over the filter, turning the filter off leaves the buff lit.
    expect(pressBench(buff, { filter: "HEALER", cls: null }, { filter: "HEALER" }, 6)).toEqual({ bench: none, light: buff });
    // All clears both.
    expect(pressBench(two.light, two.bench, { filter: "ALL" }, 7)).toEqual({ bench: none, light: null });
  });

  it("rings only the badge that would play a lit role, never with the plate's ring (the owner, option B)", () => {
    const healers: Light = { kind: "role", role: "HEALER", n: 1 };
    const feral = { wowClass: "DRUID", state: "IN", role: "TANK", offRole: "HEALER" } as const;
    // Tanking on MS, heals on OS: the OS badge.
    expect(badgeLit(healers, none, feral, "MAIN")).toBe("OFF");
    // Healing on their OS already: the plate's ring, no badge.
    expect(badgeLit(healers, none, feral, "OFF")).toBe(null);
    // Playing their OS, the MS badge fills a lit Tanks.
    expect(badgeLit({ kind: "role", role: "TANK", n: 1 }, none, feral, "OFF")).toBe("MAIN");
    // Both specs heal: the plate's ring only.
    expect(badgeLit(healers, none, { wowClass: "PRIEST", state: "IN", role: "HEALER", offRole: "HEALER" }, "MAIN")).toBe(null);
    // Neither spec heals, or no OS at all.
    expect(badgeLit(healers, none, { wowClass: "ROGUE", state: "IN", role: "DAMAGE", offRole: null }, "MAIN")).toBe(null);
    // Not in tonight, or a buff, token or class alone: nothing.
    expect(badgeLit(healers, none, { ...feral, state: "OUT" }, "MAIN")).toBe(null);
    expect(badgeLit({ kind: "token", group: "WARDEN", n: 1 }, none, feral, "MAIN")).toBe(null);
    expect(badgeLit({ kind: "bench", n: 1 }, { filter: "ALL", cls: "DRUID" }, feral, "MAIN")).toBe(null);
    // The Bench's filter counts, with its class matching.
    expect(badgeLit({ kind: "bench", n: 1 }, { filter: "HEALER", cls: "DRUID" }, feral, "MAIN")).toBe("OFF");
    expect(badgeLit({ kind: "bench", n: 1 }, { filter: "HEALER", cls: "PRIEST" }, feral, "MAIN")).toBe(null);
  });
});
