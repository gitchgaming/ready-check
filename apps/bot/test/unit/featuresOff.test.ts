// The plan's switches, Discord's side: while Freelancers are off, Approve
// offers Raider and Trial only, every request starts as a Trial, and
// /roster lists and counts no Freelancers.
import { afterEach, describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import type { RosterEntry } from "@ready-check/core/teams.js";
import * as bot from "../../src/lib/approvePicker.js";
import { rosterMessage } from "../../src/lib/rosterView.js";
import { TEXT as JOIN_TEXT, joinPost, redrawnJoinPost } from "../../src/commands/join.js";
import { requestText, type ListRequest } from "../../src/lib/requestsView.js";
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

  it("/roster lists and counts none of the guild's Freelancers", () => {
    const base = {
      version: 1, displayName: "x", alsoOn: [], limitedTo: null, addedAt: new Date("2026-12-01T00:00:00Z"), reviewBy: null, reviewDue: false,
    };
    const raider: RosterEntry = { ...base, teamMemberId: "tm-1", guildFreelancerId: null, personId: "p-1", type: "RAIDER", freelancer: false,
      characters: [{ id: "c-1", firstName: "Raelyn", lastName: "Brightsong", class: "PALADIN", main: "Holy", off: null, mainRole: "HEALER", isMain: true }] };
    const freelancer: RosterEntry = { ...base, teamMemberId: null, guildFreelancerId: "gf-2", personId: "p-2", type: "FREE_LANCER", freelancer: true,
      characters: [{ id: "c-2", firstName: "Niamh", lastName: "Oakleaf", class: "MAGE", main: "Frost", off: null, mainRole: "DAMAGE", isMain: false }] };
    const team = { id: "00000000-0000-4000-8000-000000000001", name: "Main Raid", guildName: "Ascend", counts: { raiders: 1, trials: 0, freelancers: 1 } };
    setFeatures({ freelancers: false });
    const off = payloadText(rosterMessage(team, [raider, freelancer], 0, new Date(), [], ["Brena Hopeful"]) as never);
    expect(off).toContain("Raelyn");
    expect(off).not.toMatch(/Niamh|Freelancer|Brena/);
    setFeatures({ freelancers: true });
    expect(payloadText(rosterMessage(team, [raider, freelancer], 0, new Date()) as never)).toContain("Niamh");
  });
});

describe("words that follow the Freelancers switch", () => {
  const post = () => payloadText(joinPost({ id: "00000000-0000-4000-8000-000000000001", name: "Yikes" }, "Join us!") as never);
  const json = () => (joinPost({ id: "00000000-0000-4000-8000-000000000001", name: "Yikes" }, "Join us!").components as { toJSON(): unknown }[]).map((c) => c.toJSON());

  it("the Join post offers the Raider or Freelancer choice only while Freelancers are on", () => {
    setFeatures({ freelancers: false });
    expect(post()).not.toContain("Freelancer");
    expect(post()).toContain("You'll pick your class and specs and your character's name.");
    setFeatures({ freelancers: true });
    expect(post()).toContain("whether you want to be a Raider or a Freelancer");
  });

  it("a Join post drawn before the switch changed is redrawn on press, keeping the officer's message", () => {
    setFeatures({ freelancers: true });
    const old = json();
    expect(redrawnJoinPost(old)).toBeNull(); // already right
    setFeatures({ freelancers: false });
    const fresh = redrawnJoinPost(old)!;
    const text = JSON.stringify(fresh);
    expect(text).not.toContain("Freelancer");
    expect(text).toContain("Join us!");
    expect(fresh).toEqual(json());
    expect(JSON.stringify(old)).toContain("Freelancer"); // the input isn't changed
  });

  it("requests don't say Raider or Freelancer while Freelancers are off", () => {
    const r = { memberId: "00000000-0000-4000-8000-000000000009", personId: "p", discordId: "950000000000000001", displayName: "Asker", commitment: "EVERY_RAID",
      requestedAt: new Date(1_767_000_000_000), requestedAtMs: 1_767_000_000_000, note: null, post: null, isTest: false, mayDecide: true, member: null,
      characters: [{ id: "c", firstName: "Maelis", lastName: "Hopeful", class: "DRUID", main: "Restoration", off: null }] } as ListRequest;
    setFeatures({ freelancers: false });
    expect(requestText(r)).not.toContain("Wants to join");
    expect(payloadText(draw() as never)).not.toContain("Wants to join");
    setFeatures({ freelancers: true });
    expect(requestText(r)).toContain("Wants to join as Raider");
    expect(payloadText(draw() as never)).toContain("Wants to join as Freelancer");
  });
});

describe("with alts off", () => {
  it("/roster shows mains only", () => {
    const entry: RosterEntry = { version: 1, displayName: "x", alsoOn: [], limitedTo: null, addedAt: new Date("2026-12-01T00:00:00Z"), reviewBy: null, reviewDue: false,
      teamMemberId: "tm-1", guildFreelancerId: null, personId: "p-1", type: "RAIDER", freelancer: false,
      characters: [
        { id: "c-1", firstName: "Raelyn", lastName: "Brightsong", class: "PALADIN", main: "Holy", off: null, mainRole: "HEALER", isMain: true },
        { id: "c-3", firstName: "Shieldy", lastName: "Shieldheart", class: "WARRIOR", main: "Protection", off: null, mainRole: "TANK", isMain: false },
      ] };
    const team = { id: "00000000-0000-4000-8000-000000000001", name: "Main Raid", guildName: "Ascend", counts: { raiders: 1, trials: 0, freelancers: 0 } };
    setFeatures({ alts: false });
    expect(payloadText(rosterMessage(team, [entry], 0, new Date()) as never)).not.toContain("Shieldy");
    setFeatures({ alts: true });
    expect(payloadText(rosterMessage(team, [entry], 0, new Date()) as never)).toContain("Shieldy");
  });

  it("/join points nobody to adding alts", () => {
    setFeatures({ alts: false });
    expect(JOIN_TEXT.sent).not.toContain("alts");
    expect(JOIN_TEXT.autoApproved("Main Guild", "Trial")).not.toContain("alts");
    setFeatures({ alts: true });
    expect(JOIN_TEXT.sent).toContain("Add alts with /profile");
    expect(JOIN_TEXT.autoApproved("Main Guild", "Trial")).toContain("add your alts");
  });
});
