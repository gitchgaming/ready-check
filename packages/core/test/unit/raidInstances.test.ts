import { describe, expect, it } from "vitest";
import { INSTANCE_CODES, instanceSize, raidLabel } from "../../src/raidInstances.js";

describe("WoW Forever's raids", () => {
  it("offers Barrow Deeps (10), Hyjal Summit (20) and Onyxia's Lair (40), each at its one size", () => {
    expect(INSTANCE_CODES.map((c) => raidLabel({ instance: c, size: instanceSize(c) }))).toEqual(["Barrow Deeps (10)", "Hyjal Summit (20)", "Onyxia's Lair (40)"]);
  });

  it("still names raids stored with a retired Vanilla code", () => {
    expect(raidLabel({ instance: "MC", size: 40 })).toBe("Molten Core (40)");
    expect(raidLabel({ instance: "ZG", size: 20 })).toBe("Zul'Gurub (20)");
    expect(raidLabel({ instance: "SOMETHING", size: 10 })).toBe("SOMETHING (10)");
  });
});
