// The owner's staging feedback, 2026-12-29: /schedule's line when more are in
// than the raids hold, and test raider presets that follow the switches.
import { afterEach, describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { shownGhostPresets } from "@ready-check/core/ghosts.js";
import { SCHEDULE_TEXT, nightSpots } from "../../src/commands/schedule.js";
import { POST_TEXT } from "../../src/lib/schedulePosts.js";

afterEach(() => setFeatures());

describe("spots on /schedule night:", () => {
  const raid = (size: number, cancelled = false) => ({ size, cancelled });
  it("adds raids of one size, which run side by side", () => {
    expect(nightSpots([raid(10), raid(10)])).toBe(20);
    expect(nightSpots([raid(40)])).toBe(40);
  });
  it("can't tell for mixed sizes (they may be rounds), and leaves out cancelled raids", () => {
    expect(nightSpots([raid(40), raid(20), raid(20)])).toBeNull();
    expect(nightSpots([raid(10), raid(40, true)])).toBe(10);
    expect(nightSpots([])).toBeNull();
  });
  it("says available for spots only when more are in than fit", () => {
    expect(SCHEDULE_TEXT.summary(40, "4 Tanks", 20)).toBe("**40 available for 20 spots**: 4 Tanks");
    expect(SCHEDULE_TEXT.summary(18, "", 20)).toBe("**18 in**");
    expect(SCHEDULE_TEXT.summary(40, "", null)).toBe("**40 in**");
  });
});

describe("ghost presets", () => {
  it("hide the alts preset while alts are off", () => {
    setFeatures({ alts: false });
    expect(shownGhostPresets()).not.toContain("alts");
    setFeatures({ alts: true });
    expect(shownGhostPresets()).toContain("alts");
  });
});

it("the schedule post says times are in your timezone", () => {
  expect(POST_TEXT.yourZone).toBe("-# Times are shown in your timezone.");
});
