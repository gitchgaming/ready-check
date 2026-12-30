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

const now = (place: bot.Place, teams: string[]): bot.Pick => ({ place, mode: "now", teams, chose: true });
const later = (place: bot.Place): bot.Pick => ({ place, mode: "later", teams: [], chose: true });

describe("the rules are the site's", () => {
  const starts = [["EVERY_RAID", AZ], ["WHEN_FREE", AZ], ["EVERY_RAID", [AZ[0]!]], ["WHEN_FREE", []], ["EVERY_RAID", []]] as const;
  it.each(starts)("startPick(%s) matches", (c, ids) => expect(bot.startPick(c, [...ids])).toEqual(site.startPick(c, [...ids])));
  it.each(starts)("startPick(%s) for a leader or officer matches", (c, ids) => expect(bot.startPick(c, [...ids], true, true)).toEqual(site.startPick(c, [...ids], true, true)));

  // Owner, 2026-12-30: leaders and officers are treated as Raiders.
  it("starts someone holding a mapped role on Raider; a Freelancer request stays Freelancer", () => {
    expect(bot.startPick("EVERY_RAID", AZ, true, true).place).toBe("RAIDER");
    expect(bot.startPick("EVERY_RAID", AZ, false, true).place).toBe("RAIDER");
    expect(bot.startPick("WHEN_FREE", AZ, false, true).place).toBe("RAIDER");
    expect(bot.startPick("WHEN_FREE", AZ, true, true).place).toBe("FREE_LANCER");
    expect(bot.startPick("EVERY_RAID", AZ).place).toBe("TRIAL");
  });

  const picks: bot.Pick[] = [
    now("FREE_LANCER", AZ),
    now("FREE_LANCER", [AZ[1]!]),
    now("FREE_LANCER", [AZ[0]!, AZ[2]!]),
    now("TRIAL", []),
    now("TRIAL", [AZ[2]!]),
    now("RAIDER", [AZ[0]!]),
    later("TRIAL"),
    later("FREE_LANCER"),
    { ...bot.startPick("EVERY_RAID", AZ) },
    { ...bot.startPick("WHEN_FREE", AZ) },
  ];
  it("setPlace, setMode and pickTeam match for every pick, place, mode and team", () => {
    for (const p of picks) {
      for (const place of ["RAIDER", "TRIAL", "FREE_LANCER"] as const) expect(bot.setPlace(p, place, AZ)).toEqual(site.setPlace(p, place, AZ));
      for (const mode of ["now", "later"] as const) expect(bot.setMode(p, mode, AZ)).toEqual(site.setMode(p, mode, AZ));
      for (const id of AZ) expect(bot.pickTeam(p, id, AZ)).toEqual(site.pickTeam(p, id, AZ));
      expect(bot.canApprove(p, AZ)).toBe(site.canApprove(p, AZ));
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

  it("a Freelancer's last team stays; to Freelancer on Pick now selects every team; back keeps one only when one was selected", () => {
    expect(site.pickTeam(now("FREE_LANCER", [AZ[0]!]), AZ[0]!, AZ).teams).toEqual([AZ[0]]);
    expect(site.setPlace(now("TRIAL", []), "FREE_LANCER", AZ).teams).toEqual(AZ);
    expect(site.setPlace(now("FREE_LANCER", AZ), "TRIAL", AZ).teams).toEqual([]);
    expect(site.setPlace(now("FREE_LANCER", [AZ[1]!]), "RAIDER", AZ).teams).toEqual([AZ[1]]);
  });
});

describe("the words are the site's", () => {
  const T = text.requests;
  it("every line and label", () => {
    // Discord's Place label is a small capitals heading, as the design draws it.
    expect(bot.PICKER_TEXT.placeLabel).toBe(`-# **${T.placeLabel.toUpperCase()}**`);
    for (const k of ["pickNow", "decideLater", "tbdLine", "freelancerLaterLine", "pickATeam", "anyTeamLine", "noTeamsLine", "lastTeam", "teamLabel", "teamsChanged"] as const) {
      expect(bot.PICKER_TEXT[k], k).toBe(T[k]);
    }
    for (const n of [["Main Raid"], ["Alt Raid", "Main Raid"], ["A", "B", "C"]]) expect(bot.PICKER_TEXT.someTeamsLine(n)).toBe(T.someTeamsLine(n));
    expect(bot.PICKER_TEXT.joinsLine("Main Raid", "Trial")).toBe(T.joinsLine("Main Raid", "Trial"));
  });

  it("result lines, name first, on both doors", () => {
    const cases: [string, string | null, string | null, boolean, string[] | null, string][] = [
      ["Freelancer", null, null, false, null, "Maelis Hopeful approved as Freelancer for any team. We'll let them know."],
      ["Freelancer", null, null, false, ["Alt Raid", "Main Raid"], "Maelis Hopeful approved as Freelancer for Alt Raid and Main Raid only. We'll let them know."],
      ["Freelancer", null, null, false, [], "Maelis Hopeful approved as Freelancer. Teams to be decided. We'll let them know."],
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
  it("Decide later: Place, then Pick now and Decide later, no team boxes, the line, Approve and Cancel", () => {
    const view = draw(later("TRIAL"));
    expect(buttonLabels(view).map((b) => b.label)).toEqual(["Raider", "✓ Trial", "Freelancer", "Pick now", "✓ Decide later", "Approve Maelis", "Cancel"]);
    expect(payloadText(view)).toContain("Welcome in the guild now. The officers pick a team soon.");
    expect(payloadText(view)).toContain("Wants to join as a Raider");
  });

  it("Pick now: the teams A to Z; with none picked Approve is disabled and the line says why", () => {
    const view = draw(now("TRIAL", []));
    expect(buttonLabels(view).map((b) => b.label)).toEqual(["Raider", "✓ Trial", "Freelancer", "✓ Pick now", "Decide later", "Alt Raid", "Main Raid", "Weekend Raid", "Approve Maelis", "Cancel"]);
    expect(payloadText(view)).toContain("Pick a team, or choose Decide later.");
    expect(buttonLabels(view).find((b) => b.label.startsWith("Approve "))!.disabled).toBe(true);
    expect(buttonLabels(draw(now("TRIAL", [AZ[1]!]))).find((b) => b.label.startsWith("Approve "))!.disabled).toBe(false);
  });

  it("a Freelancer: every team selected, any team; one left is disabled with the hint; Decide later says they wait", () => {
    expect(payloadText(draw(now("FREE_LANCER", AZ)))).toContain("Can sign up for any team, including teams added later.");
    const one = draw(now("FREE_LANCER", [AZ[1]!]));
    expect(payloadText(one)).toContain("Can sign up for Main Raid only.");
    expect(payloadText(one)).toContain("At least one team stays selected.");
    expect(buttonLabels(one).find((b) => b.label === "✓ Main Raid")!.disabled).toBe(true);
    expect(payloadText(draw(later("FREE_LANCER")))).toContain("They can't sign up for a team until an officer picks their teams.");
  });

  it("no teams: no Teams choice, and says so", () => {
    const view = draw(bot.startPick("WHEN_FREE", []), []);
    expect(buttonLabels(view).map((b) => b.label)).toEqual(["Raider", "Trial", "✓ Freelancer", "Approve Maelis", "Cancel"]);
    expect(payloadText(view)).toContain("This guild has no teams yet. They can sign up for any team you add.");
    expect(bot.decision(bot.startPick("WHEN_FREE", []), [])).toEqual({ teams: "all" });
    expect(bot.decision(bot.startPick("EVERY_RAID", []), [])).toEqual({});
  });

  it("escapes names, and never pings", () => {
    const view = draw(now("FREE_LANCER", [team(9).id]), [team(9, "[Click](https://x.example)"), team(8, "*Alt*")], { name: "**Boo**" });
    expect(payloadText(view)).toContain("\\*\\*Boo\\*\\*");
    expect(payloadText(view)).toContain("\\[Click\\]");
    expect(view.allowedMentions).toEqual({ parse: [] });
  });

  it.each([1, 5, 10, 19, 20])("%i teams stay within 40 components and 100-character ids, for every place and mode", (n) => {
    const teams = Array.from({ length: n }, (_, i) => team(i + 1));
    const ids = teams.map((t) => t.id);
    for (const pick of [now("TRIAL", []), now("FREE_LANCER", ids), now("FREE_LANCER", [ids[0]!]), later("RAIDER"), later("FREE_LANCER")]) {
      const view = draw(pick, teams, { notice: "A notice" });
      expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
      for (const b of buttonLabels(view)) expect(b.id.length).toBeLessThanOrEqual(100);
      expect(buttonLabels(view).filter((b) => /Team \d/.test(b.label))).toHaveLength(pick.mode === "now" ? n : 0);
    }
  });

  it("the built message at 20 teams on Pick now is 40 components, Discord's limit, with the Which teams label", () => {
    const teams = Array.from({ length: 20 }, (_, i) => team(i + 1));
    expect(flattenComponents(draw(now("FREE_LANCER", teams.map((t) => t.id)), teams)).length).toBe(40);
    // A notice adds words, never components.
    const noticed = draw(now("FREE_LANCER", teams.map((t) => t.id)), teams, { notice: "Someone changed the teams. Pick again." });
    expect(flattenComponents(noticed).length).toBeLessThanOrEqual(40);
  });

  it("labels the team boxes under Pick now: Which teams for a Freelancer, Which team for a Raider or Trial, and none under Decide later", () => {
    const teams = [team(1), team(2)];
    expect(payloadText(draw(now("FREE_LANCER", teams.map((t) => t.id)), teams))).toContain("-# Which teams");
    expect(payloadText(draw(now("RAIDER", [teams[0]!.id]), teams))).toContain("-# Which team\n");
    expect(payloadText(draw(bot.startPick("EVERY_RAID", teams.map((t) => t.id)), teams))).not.toContain("Which team");
  });

  it("above 20 teams: no team boxes, approve on the site; a Freelancer on Pick now is any team, on Decide later waits", () => {
    const teams = Array.from({ length: 21 }, (_, i) => team(i + 1));
    const view = draw(bot.startPick("WHEN_FREE", teams.map((t) => t.id)), teams);
    expect(buttonLabels(view).map((b) => b.label)).toEqual(["Raider", "Trial", "✓ Freelancer", "✓ Pick now", "Decide later", "Approve Maelis", "Cancel"]);
    expect(payloadText(view)).toContain("To choose teams, approve on the site.");
    const ok = buttonLabels(view).find((b) => b.label.startsWith("Approve "))!.id;
    const parsed = bot.parsePickerId(ok)!;
    expect(bot.decision(bot.decodeState(parsed.state, teams)!, teams)).toEqual({ teams: "all" });
    expect(bot.decision(later("FREE_LANCER"), teams)).toEqual({ teams: "later" });
    // A Raider or Trial's team is the site's above 20: here they wait.
    const trial = draw(now("TRIAL", []), teams);
    expect(buttonLabels(trial).map((b) => b.label)).toEqual(["Raider", "✓ Trial", "Freelancer", "Approve Maelis", "Cancel"]);
    expect(buttonLabels(trial).find((b) => b.label.startsWith("Approve "))!.disabled).toBe(false);
  });
});

describe("the ids", () => {
  it("carry the pick, so every tap redraws from the id alone", () => {
    const pick = now("FREE_LANCER", [AZ[0]!, AZ[2]!]);
    const view = draw(pick, TEAMS);
    for (const b of buttonLabels(view)) {
      expect(b.id.startsWith("rc-req:c"), b.id).toBe(true);
      const parsed = bot.parsePickerId(b.id)!;
      expect(parsed, b.id).toBeDefined();
      expect(parsed.old).toBeUndefined();
      expect(parsed.fp).toBe(bot.fingerprint(TEAMS));
      expect(bot.decodeState(parsed.state, TEAMS)!.teams.sort()).toEqual(pick.teams.sort());
    }
  });

  it("carry whether the officer chose the mode, so switching place follows the start until they do", () => {
    const start = bot.startPick("EVERY_RAID", AZ);
    const view = draw(start);
    const free = bot.parsePickerId(buttonLabels(view).find((b) => b.label === "Freelancer")!.id)!;
    const after = bot.applyTap(bot.decodeState(free.state, TEAMS)!, free.tap, TEAMS);
    expect(after).toMatchObject({ place: "FREE_LANCER", mode: "now" });
    const chosen = draw(bot.setMode(start, "later", AZ));
    const free2 = bot.parsePickerId(buttonLabels(chosen).find((b) => b.label === "Freelancer")!.id)!;
    expect(bot.applyTap(bot.decodeState(free2.state, TEAMS)!, free2.tap, TEAMS)).toMatchObject({ place: "FREE_LANCER", mode: "later" });
  });

  it("a team's tap is by id order, so a rename never moves a pick", () => {
    const view = draw(now("TRIAL", []));
    const weekend = buttonLabels(view).find((b) => b.label === "Weekend Raid")!.id;
    const renamed = TEAMS.map((t) => (t.name === "Weekend Raid" ? { ...t, name: "Aardvark Raid" } : t));
    const parsed = bot.parsePickerId(weekend)!;
    expect(bot.fingerprint(renamed)).toBe(parsed.fp);
    const after = bot.applyTap(bot.decodeState(parsed.state, renamed)!, parsed.tap, renamed);
    expect(after.teams).toEqual([team(3).id]);
  });

  it("the teams changing changes the fingerprint", () => {
    expect(bot.fingerprint([...TEAMS, team(4)])).not.toBe(bot.fingerprint(TEAMS));
    expect(bot.fingerprint([...TEAMS].reverse())).toBe(bot.fingerprint(TEAMS));
  });

  it("old rc-req:b ids parse as old, so a press redraws from the start", () => {
    for (const tap of ["n", "ok", "t", "0", "x"]) expect(bot.parsePickerId(`rc-req:b${tap}:11111111-1111-4111-8111-111111111111:1:t0:abcdef`)?.old).toBe(true);
  });

  it.each([
    "rc-req:cq:11111111-1111-4111-8111-111111111111:1:tN0:abcdef",
    "rc-req:cn:11111111-1111-4111-8111-111111111111:1:tN0:abcdef",
    "rc-req:cok:not-a-uuid:1:tN0:abcdef",
    "rc-req:cok:11111111-1111-4111-8111-111111111111:x:tN0:abcdef",
    "rc-req:cok:11111111-1111-4111-8111-111111111111:1:tN0:abc",
    "rc-req:cok:11111111-1111-4111-8111-111111111111:1:tN0:abcdef:list",
    "rc-req:cok:11111111-1111-4111-8111-111111111111:1:tN0:abcdef:list:1234",
    "rc-req:c20:11111111-1111-4111-8111-111111111111:1:tN0:abcdef",
  ])("parses strictly: %s is refused", (id) => expect(bot.parsePickerId(id)).toBeUndefined());

  it("a state the picker never draws is refused: two teams for a Trial, none for a Freelancer on Pick now, teams under Decide later, a bit past the teams", () => {
    expect(bot.decodeState("tN3", TEAMS)).toBeUndefined();
    expect(bot.decodeState("fN0", TEAMS)).toBeUndefined();
    expect(bot.decodeState("tL1", TEAMS)).toBeUndefined();
    expect(bot.decodeState("tN8", TEAMS)).toBeUndefined();
    expect(bot.decodeState("t0", TEAMS)).toBeUndefined();
    expect(bot.decodeState("xN1", TEAMS)).toBeUndefined();
  });
});
