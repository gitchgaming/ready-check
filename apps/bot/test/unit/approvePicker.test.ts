import { describe, expect, it } from "vitest";
import * as bot from "../../src/lib/approvePicker.js";
import * as site from "../../../web/client/src/requests/approveTeams.js";
import { text } from "../../../web/client/src/text.js";
import { REQ_LIST_TEXT } from "../../src/lib/requestsView.js";
import { buttonLabels, flattenComponents, payloadText } from "../../../../test/discord.js";

// Option B: Discord's picker. Its rules are the site's (one table run on
// both doors), its words the site's, and it stays within Discord's limits.

const team = (i: number, name = `Team ${String(i).padStart(2, "0")}`) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name });
const TEAMS = [team(3, "Weekend Raid"), team(1, "Main Raid"), team(2, "Alt Raid")];
const AZ = ["Alt Raid", "Main Raid", "Weekend Raid"].map((n) => TEAMS.find((t) => t.name === n)!.id);
const MEMBER = "11111111-1111-4111-8111-111111111111";
const draw = (pick: bot.Pick, teams = TEAMS, extra: Partial<bot.PickerInput> = {}) =>
  bot.pickerMessage({ memberId: MEMBER, requestedAt: 1_798_000_000_000, name: "Maelis Hopeful", commitment: "EVERY_RAID", teams, pick, ...extra });

describe("the rules are the site's", () => {
  const starts = [["EVERY_RAID", AZ], ["WHEN_FREE", AZ], ["EVERY_RAID", [AZ[0]!]], ["WHEN_FREE", []]] as const;
  it.each(starts)("startPick(%s) matches", (c, ids) => expect(bot.startPick(c, [...ids])).toEqual(site.startPick(c, [...ids])));

  const picks: bot.Pick[] = [
    { place: "FREE_LANCER", teams: AZ },
    { place: "FREE_LANCER", teams: [AZ[1]!] },
    { place: "FREE_LANCER", teams: [AZ[0]!, AZ[2]!] },
    { place: "TRIAL", teams: [] },
    { place: "TRIAL", teams: [AZ[2]!] },
    { place: "RAIDER", teams: [AZ[0]!] },
  ];
  it("setPlace and pickTeam match for every pick, place and team", () => {
    for (const p of picks) {
      for (const place of ["RAIDER", "TRIAL", "FREE_LANCER"] as const) expect(bot.setPlace(p, place, AZ)).toEqual(site.setPlace(p, place, AZ));
      for (const id of [null, ...AZ]) expect(bot.pickTeam(p, id, AZ)).toEqual(site.pickTeam(p, id, AZ));
    }
  });

  it('teamsToSend: "all" exactly when every team shown is still selected, or none were shown', () => {
    const cases: [string[], string[], "all" | string[]][] = [
      [AZ, AZ, "all"],
      [AZ, [AZ[0]!], [AZ[0]!]],
      [AZ, [AZ[2]!, AZ[0]!], [AZ[0]!, AZ[2]!]],
      [[], [], "all"],
    ];
    for (const [shown, checked, want] of cases) {
      expect(bot.teamsToSend({ shown, checked })).toEqual(want);
      expect(site.teamsToSend({ shown, checked })).toEqual(want);
    }
  });

  it("a Freelancer's last team stays; switching to Freelancer selects every team; back keeps one only when one was selected", () => {
    expect(site.pickTeam({ place: "FREE_LANCER", teams: [AZ[0]!] }, AZ[0]!, AZ).teams).toEqual([AZ[0]]);
    expect(site.setPlace({ place: "TRIAL", teams: [] }, "FREE_LANCER", AZ).teams).toEqual(AZ);
    expect(site.setPlace({ place: "FREE_LANCER", teams: AZ }, "TRIAL", AZ).teams).toEqual([]);
    expect(site.setPlace({ place: "FREE_LANCER", teams: [AZ[1]!] }, "RAIDER", AZ).teams).toEqual([AZ[1]]);
  });
});

describe("the words are the site's", () => {
  const T = text.requests;
  it("every line and label", () => {
    expect(bot.PICKER_TEXT.tbd).toBe(T.tbd);
    expect(bot.PICKER_TEXT.tbdLine).toBe(T.tbdLine);
    expect(bot.PICKER_TEXT.anyTeamLine).toBe(T.anyTeamLine);
    expect(bot.PICKER_TEXT.noTeamsLine).toBe(T.noTeamsLine);
    expect(bot.PICKER_TEXT.lastTeam).toBe(T.lastTeam);
    expect(bot.PICKER_TEXT.placeLabel).toBe(T.placeLabel);
    expect(bot.PICKER_TEXT.teamLabel).toBe(T.teamLabel);
    for (const n of [["Main Raid"], ["Alt Raid", "Main Raid"], ["A", "B", "C"]]) expect(bot.PICKER_TEXT.someTeamsLine(n)).toBe(T.someTeamsLine(n));
    expect(bot.PICKER_TEXT.joinsLine("Main Raid", "Trial")).toBe(T.joinsLine("Main Raid", "Trial"));
  });

  it("result lines, name first, on both doors", () => {
    const cases: [string, string | null, string | null, boolean, string[] | null, string][] = [
      ["Freelancer", null, null, false, null, "Maelis Hopeful approved as Freelancer for any team. We'll let them know."],
      ["Freelancer", null, null, false, ["Alt Raid", "Main Raid"], "Maelis Hopeful approved as Freelancer for Alt Raid and Main Raid only. We'll let them know."],
      ["Trial", "Main Raid", "Jan 25", false, null, "Maelis Hopeful approved as Trial on Main Raid, review Jan 25. We'll let them know."],
      ["Trial", null, null, true, null, "Maelis Hopeful approved as Trial. Team to be decided."],
    ];
    for (const [place, t, review, ghost, limit, want] of cases) {
      expect(T.approved("Maelis Hopeful", place, t, review, ghost, limit)).toBe(want);
      expect(REQ_LIST_TEXT.approved("Maelis Hopeful", place, t, review, ghost, limit)).toBe(want);
    }
  });
});

describe("the message", () => {
  it("draws Place, then Teams A to Z, the line and Approve and Cancel", () => {
    const view = draw({ place: "TRIAL", teams: [] });
    expect(buttonLabels(view).map((b) => b.label)).toEqual(["Raider", "✓ Trial", "Freelancer", "✓ Team to be decided", "Alt Raid", "Main Raid", "Weekend Raid", "Approve", "Cancel"]);
    expect(payloadText(view)).toContain("Welcome in the guild now. The officers pick a team soon.");
    expect(payloadText(view)).toContain("Wants to join as Raider");
  });

  it("a Freelancer: every team selected, any team; one left is disabled with the hint", () => {
    expect(payloadText(draw({ place: "FREE_LANCER", teams: AZ }))).toContain("Can sign up for any team, including teams added later.");
    const one = draw({ place: "FREE_LANCER", teams: [AZ[1]!] });
    expect(payloadText(one)).toContain("Can sign up for Main Raid only.");
    expect(payloadText(one)).toContain("At least one team stays selected.");
    expect(buttonLabels(one).find((b) => b.label === "✓ Main Raid")!.disabled).toBe(true);
    expect(buttonLabels(one).map((b) => b.label)).not.toContain("Team to be decided");
  });

  it("no teams: a Freelancer has no Teams row and says so", () => {
    const view = draw({ place: "FREE_LANCER", teams: [] }, []);
    expect(buttonLabels(view).map((b) => b.label)).toEqual(["Raider", "Trial", "✓ Freelancer", "Approve", "Cancel"]);
    expect(payloadText(view)).toContain("This guild has no teams yet. They can sign up for any team you add.");
    expect(bot.decision({ place: "FREE_LANCER", teams: [] }, [])).toEqual({ teams: "all" });
  });

  it("escapes names, and never pings", () => {
    const view = draw({ place: "FREE_LANCER", teams: [team(9).id] }, [team(9, "[Click](https://x.example)"), team(8, "*Alt*")], { name: "**Boo**" });
    expect(payloadText(view)).toContain("\\*\\*Boo\\*\\*");
    expect(payloadText(view)).toContain("\\[Click\\]");
    expect(view.allowedMentions).toEqual({ parse: [] });
  });

  it.each([1, 5, 10, 19, 20])("%i teams stay within 40 components and 100-character ids, for every place", (n) => {
    const teams = Array.from({ length: n }, (_, i) => team(i + 1));
    const ids = teams.map((t) => t.id);
    for (const pick of [{ place: "TRIAL", teams: [] }, { place: "FREE_LANCER", teams: ids }, { place: "FREE_LANCER", teams: [ids[0]!] }] as bot.Pick[]) {
      const view = draw(pick, teams, { list: { page: 999 } });
      expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
      for (const b of buttonLabels(view)) expect(b.id.length).toBeLessThanOrEqual(100);
      expect(buttonLabels(view).filter((b) => /Team \d/.test(b.label))).toHaveLength(n);
    }
  });

  it("above 20 teams: no Teams row, approve on the site; a Freelancer is any team", () => {
    const teams = Array.from({ length: 21 }, (_, i) => team(i + 1));
    const view = draw(bot.startPick("WHEN_FREE", teams.map((t) => t.id)), teams);
    expect(buttonLabels(view).map((b) => b.label)).toEqual(["Raider", "Trial", "✓ Freelancer", "Approve", "Cancel"]);
    expect(payloadText(view)).toContain("To choose teams, approve on the site.");
    const ok = buttonLabels(view).find((b) => b.label === "Approve")!.id;
    const parsed = bot.parsePickerId(ok)!;
    expect(bot.decision(bot.decodeState(parsed.state, teams)!, teams)).toEqual({ teams: "all" });
  });
});

describe("the ids", () => {
  it("carry the pick, so every tap redraws from the id alone", () => {
    const pick: bot.Pick = { place: "FREE_LANCER", teams: [AZ[0]!, AZ[2]!] };
    const view = draw(pick, TEAMS, { list: { page: 3 } });
    for (const b of buttonLabels(view)) {
      const parsed = bot.parsePickerId(b.id)!;
      expect(parsed, b.id).toBeDefined();
      expect(parsed.list).toEqual({ page: 3 });
      expect(parsed.fp).toBe(bot.fingerprint(TEAMS));
      expect(bot.decodeState(parsed.state, TEAMS)!.teams.sort()).toEqual(pick.teams.sort());
    }
  });

  it("a team's tap is by id order, so a rename never moves a pick", () => {
    const view = draw({ place: "TRIAL", teams: [] });
    const weekend = buttonLabels(view).find((b) => b.label === "Weekend Raid")!.id;
    const renamed = TEAMS.map((t) => (t.name === "Weekend Raid" ? { ...t, name: "Aardvark Raid" } : t));
    const parsed = bot.parsePickerId(weekend)!;
    expect(bot.fingerprint(renamed)).toBe(parsed.fp);
    const after = bot.applyTap(bot.decodeState(parsed.state, renamed)!, parsed.tap, renamed);
    expect(after.teams).toEqual([team(3).id]);
  });

  it("a Raider or Trial's selected team, tapped again, goes back to Team to be decided; a Freelancer's toggles", () => {
    const tapOn = (pick: bot.Pick, label: string) => {
      const parsed = bot.parsePickerId(buttonLabels(draw(pick)).find((b) => b.label.replace("✓ ", "") === label)!.id)!;
      return bot.applyTap(bot.decodeState(parsed.state, TEAMS)!, parsed.tap, TEAMS);
    };
    const main = TEAMS.find((t) => t.name === "Main Raid")!.id;
    expect(tapOn({ place: "TRIAL", teams: [main] }, "Main Raid")).toEqual({ place: "TRIAL", teams: [] });
    expect(tapOn({ place: "RAIDER", teams: [main] }, "Main Raid")).toEqual({ place: "RAIDER", teams: [] });
    expect(tapOn({ place: "RAIDER", teams: [] }, "Main Raid")).toEqual({ place: "RAIDER", teams: [main] });
    expect(tapOn({ place: "FREE_LANCER", teams: [...AZ] }, "Main Raid").teams.sort()).toEqual(AZ.filter((id) => id !== main).sort());
  });

  it("the teams changing changes the fingerprint", () => {
    expect(bot.fingerprint([...TEAMS, team(4)])).not.toBe(bot.fingerprint(TEAMS));
    expect(bot.fingerprint([...TEAMS].reverse())).toBe(bot.fingerprint(TEAMS));
  });

  it.each([
    "rc-req:bq:11111111-1111-4111-8111-111111111111:1:t0:abcdef",
    "rc-req:bok:not-a-uuid:1:t0:abcdef",
    "rc-req:bok:11111111-1111-4111-8111-111111111111:x:t0:abcdef",
    "rc-req:bok:11111111-1111-4111-8111-111111111111:1:t0:abc",
    "rc-req:bok:11111111-1111-4111-8111-111111111111:1:t0:abcdef:list",
    "rc-req:bok:11111111-1111-4111-8111-111111111111:1:t0:abcdef:list:1234",
    "rc-req:b20:11111111-1111-4111-8111-111111111111:1:t0:abcdef",
  ])("parses strictly: %s is refused", (id) => expect(bot.parsePickerId(id)).toBeUndefined());

  it("a state the picker never draws is refused: two teams for a Trial, none for a Freelancer, a bit past the teams", () => {
    expect(bot.decodeState("t3", TEAMS)).toBeUndefined();
    expect(bot.decodeState("f0", TEAMS)).toBeUndefined();
    expect(bot.decodeState("t8", TEAMS)).toBeUndefined();
    expect(bot.decodeState("x1", TEAMS)).toBeUndefined();
  });
});
