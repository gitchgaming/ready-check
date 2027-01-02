// The plan's switches, Discord's side.
import { afterEach, describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import * as bot from "../../src/lib/approvePicker.js";
import { TEXT as JOIN_TEXT, joinPost } from "../../src/commands/join.js";
import { buttonLabels, payloadText } from "../../../../test/discord.js";

const TEAMS = [{ id: "00000000-0000-4000-8000-000000000001", name: "Main Raid" }];
const draw = () =>
  bot.pickerMessage({ memberId: "11111111-1111-4111-8111-111111111111", requestedAt: 1_798_000_000_000, name: "Maelis Hopeful", commitment: "EVERY_RAID", teams: TEAMS, pick: bot.startPick("EVERY_RAID", [TEAMS[0]!.id], false) });

afterEach(() => setFeatures());

describe("with several teams off", () => {
  it("and one team, Approve asks no team: a Raider or Trial goes straight onto it", () => {
    setFeatures({ multipleTeams: false });
    const labels = buttonLabels(draw() as never).map((b: { label: string }) => b.label);
    expect(labels).toEqual(["Raider", "✓ Trial", "Freelancer", "Approve Maelis", "Cancel"]);
    expect(payloadText(draw() as never)).toContain("Joins Main Raid as a Trial");
  });
});

it("the Join post never asks Raider or Freelancer: that's step 1's", () => {
  const post = payloadText(joinPost({ id: "00000000-0000-4000-8000-000000000001", name: "Yikes" }, "Join us!") as never);
  expect(post).not.toContain("Freelancer");
  expect(post).toContain("Join us!");
  expect(post).toContain("You never need to sign in anywhere.");
});

describe("with alts off", () => {
  it("/join points nobody to adding alts", () => {
    for (const alts of [false, true]) {
      setFeatures({ alts });
      expect(JOIN_TEXT.sent("Main Guild", "Maelis Dawnfeather")).not.toContain("alts");
      expect(JOIN_TEXT.autoApproved("Main Guild", "Trial", true)).not.toContain("alts");
    }
  });
});
