// The plan's switches, Discord's side: while Freelancers are off, Approve
// offers Raider and Trial only and every request starts as a Trial.
import { afterEach, describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import * as bot from "../../src/lib/approvePicker.js";
import { TEXT as JOIN_TEXT, joinPost } from "../../src/commands/join.js";
import { buttonLabels, payloadText } from "../../../../test/discord.js";

const TEAMS = [{ id: "00000000-0000-4000-8000-000000000001", name: "Main Raid" }];
const draw = () =>
  bot.pickerMessage({ memberId: "11111111-1111-4111-8111-111111111111", requestedAt: 1_798_000_000_000, name: "Maelis Hopeful", commitment: "WHEN_FREE", teams: TEAMS, pick: bot.startPick("WHEN_FREE", [TEAMS[0]!.id], false) });

afterEach(() => setFeatures());

describe("with Freelancers off", () => {
  it("Approve offers Raider and Trial, and a Freelancer's request starts as a Trial", () => {
    setFeatures({ freelancers: false });
    expect(bot.startPick("WHEN_FREE", [TEAMS[0]!.id], false).place).toBe("TRIAL");
    const labels = buttonLabels(draw() as never).map((b: { label: string }) => b.label);
    expect(labels).toEqual(expect.arrayContaining(["Raider", "✓ Trial"]));
    expect(labels.some((l: string) => l.includes("Freelancer"))).toBe(false);
    setFeatures({ freelancers: true });
    expect(buttonLabels(draw() as never).map((b: { label: string }) => b.label).some((l: string) => l.includes("Freelancer"))).toBe(true);
  });

  it("with several teams off and one team, Approve asks no team: a Raider or Trial goes straight onto it", () => {
    setFeatures({ freelancers: false, multipleTeams: false });
    const labels = buttonLabels(draw() as never).map((b: { label: string }) => b.label).join(" | ");
    expect(labels).not.toMatch(/Pick now|Decide later|Main Raid/);
    expect(payloadText(draw() as never)).toContain("Main Raid");
    setFeatures({ multipleTeams: true });
    expect(buttonLabels(draw() as never).map((b: { label: string }) => b.label).join(" | ")).toMatch(/Pick now/);
  });

});

describe("words that follow the Freelancers switch", () => {
  const post = () => payloadText(joinPost({ id: "00000000-0000-4000-8000-000000000001", name: "Yikes" }, "Join us!") as never);

  it("the Join post never asks Raider or Freelancer: that's step 1's", () => {
    for (const freelancers of [false, true]) {
      setFeatures({ freelancers });
      expect(post()).not.toContain("Freelancer");
      expect(post()).toContain("Join us!");
      expect(post()).toContain("You never need to sign in anywhere.");
    }
  });

  it("requests don't say Raider or Freelancer while Freelancers are off", () => {
    setFeatures({ freelancers: false });
    expect(payloadText(draw() as never)).not.toContain("Wants to join");
    setFeatures({ freelancers: true });
    expect(payloadText(draw() as never)).toContain("Wants to join as a Freelancer");
  });
});

describe("with alts off", () => {
  it("/join points nobody to adding alts", () => {
    for (const alts of [false, true]) {
      setFeatures({ alts });
      expect(JOIN_TEXT.sent("Main Guild", "Maelis Dawnfeather")).not.toContain("alts");
      expect(JOIN_TEXT.autoApproved("Main Guild", "Trial")).not.toContain("alts");
    }
  });
});
