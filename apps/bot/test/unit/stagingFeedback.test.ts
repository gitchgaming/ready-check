// The owner's staging feedback, 2026-12-29: test raider presets that follow the switches.
import { afterEach, describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { shownGhostPresets } from "@ready-check/core/ghosts.js";

afterEach(() => setFeatures());

describe("ghost presets", () => {
  it("hide the alts preset while alts are off", () => {
    setFeatures({ alts: false });
    expect(shownGhostPresets()).not.toContain("alts");
    setFeatures({ alts: true });
    expect(shownGhostPresets()).toContain("alts");
  });
});

