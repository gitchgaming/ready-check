// My attendance: every night leads with one mark, so they line up in a column.
import { describe, expect, it } from "vitest";
import { drawMyAttendance } from "../../src/commands/myAttendance.js";
import { payloadText } from "../../../../test/discord.js";

const raids = [{ instance: "ONY", size: 40, title: null, number: null, cancelled: false }];
const night = (n: number, over: object = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  startsAt: new Date(Date.now() + n * 86_400_000),
  weekly: true,
  cancelled: false,
  raids,
  out: false,
  signedUp: false,
  broughtIn: false,
  ...over,
});
type Nights = ReturnType<typeof night>[];
const rows = (type: "RAIDER" | "FREE_LANCER", nights: Nights, offNights: Nights) => {
  const team = { teamId: "00000000-0000-4000-8000-0000000000aa", teamName: "Main Raid", timezone: "America/Chicago", type, nights, offNights };
  const lines = payloadText(drawMyAttendance([team], "all", undefined, () => "abcdef") as never).split("\n");
  return lines.flatMap((l, i) => (/<t:\d+:F>/.test(l) ? [`${l.replace(/<t:\d+:F>/, "when")} / ${lines[i + 1]}`] : []));
};

describe("My attendance's marks", () => {
  it("for a Raider", () => {
    expect(rows("RAIDER", [night(1), night(2, { out: true }), night(3, { cancelled: true })], [night(4), night(5, { signedUp: true })])).toEqual([
      "✅ **when** / Onyxia's Lair (40)",
      "❌ **when** / Onyxia's Lair (40)",
      "🚫 **when** / Onyxia's Lair (40) · Cancelled",
      "⬜ **when** / Onyxia's Lair (40)",
      "✅ **when** / Onyxia's Lair (40)",
    ]);
  });

  it("for a Freelancer, the bench turning into in", () => {
    expect(rows("FREE_LANCER", [night(1), night(2, { signedUp: true }), night(3, { signedUp: true, broughtIn: true })], [])).toEqual([
      "⬜ **when** / Onyxia's Lair (40)",
      "🟦 **when** / Onyxia's Lair (40) · On the bench",
      "✅ **when** / Onyxia's Lair (40)",
    ]);
  });
});
