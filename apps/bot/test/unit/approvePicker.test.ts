import { describe, expect, it } from "vitest";
import * as bot from "../../src/lib/approvePicker.js";
import * as site from "../../../web/client/src/requests/approveTeams.js";
import { text } from "../../../web/client/src/text.js";
import { REQ_LIST_TEXT } from "../../src/lib/requestsView.js";
import { buttonLabels, flattenComponents, payloadText } from "../../../../test/discord.js";

// Discord's picker. Its rules are the site's (one table run on both doors),
// its words the site's, and it stays within Discord's limits.

const team = (i: number, name = `Team ${String(i).padStart(2, "0")}`) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name });
const TEAMS = [team(3, "Weekend Raid"), team(1, "Main Raid"), team(2, "Alt Raid")];
const IDS = TEAMS.map((t) => t.id);
const ONE = [IDS[0]!];
const MEMBER = "11111111-1111-4111-8111-111111111111";
const PLACES = ["RAIDER", "TRIAL", "FREE_LANCER"] as const;
const draw = (pick: bot.Pick, teams = TEAMS, extra: Partial<bot.PickerInput> = {}) =>
  bot.pickerMessage({ memberId: MEMBER, requestedAt: 1_798_000_000_000, name: "Maelis Hopeful", commitment: "EVERY_RAID", teams, pick, ...extra });
const labels = (view: ReturnType<typeof draw>) => buttonLabels(view).map((b) => b.label);
const approve = (view: ReturnType<typeof draw>) => buttonLabels(view).find((b) => b.label.startsWith("Approve "))!;

describe("the rules are the site's", () => {
  it("startPick matches for every request, with 0, 1 and 3 teams, leader or not", () => {
    for (const c of ["EVERY_RAID", "WHEN_FREE"] as const) {
      for (const ids of [[], ONE, IDS]) for (const leads of [true, false]) expect(bot.startPick(c, ids, leads)).toEqual(site.startPick(c, ids, leads));
    }
  });

  // Owner, 2026-12-30: leaders and officers are treated as Raiders.
  it("starts on what they asked for: Freelancer, or Trial, or Raider with a mapped role; the guild's only team is picked already", () => {
    expect(bot.startPick("WHEN_FREE", IDS)).toEqual({ place: "FREE_LANCER", team: null });
    expect(bot.startPick("WHEN_FREE", ONE, true)).toEqual({ place: "FREE_LANCER", team: null });
    expect(bot.startPick("EVERY_RAID", IDS)).toEqual({ place: "TRIAL", team: null });
    expect(bot.startPick("EVERY_RAID", IDS, true)).toEqual({ place: "RAIDER", team: null });
    expect(bot.startPick("EVERY_RAID", ONE)).toEqual({ place: "TRIAL", team: ONE[0] });
  });

  it("setPlace, pickTeam, canApprove and what's sent match for every pick, place and team", () => {
    for (const ids of [[], ONE, IDS]) {
      for (const place of PLACES) {
        for (const t of [null, ...ids]) {
          const p: bot.Pick = { place, team: place === "FREE_LANCER" ? null : t };
          for (const to of PLACES) expect(bot.setPlace(p, to, ids)).toEqual(site.setPlace(p, to, ids));
          for (const id of [...ids, team(9).id]) expect(bot.pickTeam(p, id, ids)).toEqual(site.pickTeam(p, id, ids));
          expect(bot.canApprove(p, ids)).toBe(site.canApprove(p, ids));
          expect(bot.decision(p)).toEqual(site.approvePayload(p));
        }
      }
    }
  });

  it("Raider and Trial keep each other's team; Freelancer drops it and never holds one", () => {
    const trial: bot.Pick = { place: "TRIAL", team: IDS[1]! };
    expect(bot.setPlace(trial, "RAIDER", IDS)).toEqual({ place: "RAIDER", team: IDS[1] });
    const free = bot.setPlace(trial, "FREE_LANCER", IDS);
    expect(free).toEqual({ place: "FREE_LANCER", team: null });
    expect(bot.setPlace(free, "TRIAL", IDS).team).toBeNull();
    expect(bot.setPlace(free, "TRIAL", ONE).team).toBe(ONE[0]);
    expect(bot.pickTeam(free, IDS[0]!, IDS)).toEqual(free);
  });

  it("a Raider or Trial needs a team that's still there; a Freelancer needs none", () => {
    expect(bot.canApprove({ place: "TRIAL", team: null }, IDS)).toBe(false);
    expect(bot.canApprove({ place: "RAIDER", team: team(9).id }, IDS)).toBe(false);
    expect(bot.canApprove({ place: "RAIDER", team: IDS[0]! }, IDS)).toBe(true);
    expect(bot.canApprove({ place: "FREE_LANCER", team: null }, [])).toBe(true);
  });
});

describe("the words are the site's", () => {
  const T = text.requests;
  it("every line and label", () => {
    // Discord's labels are small capitals headings, as the design draws them.
    expect(bot.PICKER_TEXT.placeLabel).toBe(`-# **${T.placeLabel.toUpperCase()}**`);
    expect(bot.PICKER_TEXT.teamLabel).toBe(`-# **${T.teamLabel.toUpperCase()}**`);
    expect(bot.PICKER_TEXT.place).toEqual(T.place);
    for (const k of ["pickATeam", "freelancerLine", "teamsChanged"] as const) expect(bot.PICKER_TEXT[k], k).toBe(T[k]);
    // The site can link to Settings; Discord says where that is.
    expect(bot.PICKER_TEXT.noTeamsLine).toBe(T.noTeamsLine.replace("in Settings", "on the website"));
    expect(bot.PICKER_TEXT.joinsLine("Main Raid", "Raider")).toBe(T.joinsLine("Main Raid", "Raider"));
    expect(bot.PICKER_TEXT.joinsLine("Main Raid", "Trial", "Jan 25")).toBe(T.joinsTrialLine("Main Raid", "Jan 25"));
  });

  it("result lines, name first, on both doors", () => {
    const cases: [string, string | null, string | null, boolean, string][] = [
      ["Freelancer", null, null, false, "Maelis Hopeful approved as Freelancer. We'll let them know."],
      ["Trial", "Main Raid", "Jan 25", false, "Maelis Hopeful approved as Trial on Main Raid, review Jan 25. We'll let them know."],
      ["Raider", "Main Raid", null, true, "Maelis Hopeful approved as Raider on Main Raid."],
    ];
    for (const [place, t, review, ghost, want] of cases) {
      expect(T.approved("Maelis Hopeful", place, t, review, ghost)).toBe(want);
      expect(REQ_LIST_TEXT.approved("Maelis Hopeful", place, t, review, ghost)).toBe(want);
    }
  });
});

describe("the message", () => {
  it("a Trial with several teams: the teams A to Z; with none picked Approve is disabled and the line says why", () => {
    const view = draw({ place: "TRIAL", team: null });
    expect(labels(view)).toEqual(["Raider", "✓ Trial", "Freelancer", "Alt Raid", "Main Raid", "Weekend Raid", "Approve Maelis", "Cancel"]);
    expect(payloadText(view)).toContain("Wants to join as a Raider");
    expect(payloadText(view)).toContain("Pick a team.");
    expect(approve(view).disabled).toBe(true);
    const picked = draw({ place: "TRIAL", team: IDS[1]! });
    expect(labels(picked)).toContain("✓ Main Raid");
    expect(payloadText(picked)).toContain("Joins Main Raid as a Trial, up for review on <t:");
    expect(approve(picked).disabled).toBe(false);
  });

  it("the guild's only team needs no picking", () => {
    const view = draw(bot.startPick("EVERY_RAID", ONE), [TEAMS[0]!]);
    expect(labels(view)).toEqual(["Raider", "✓ Trial", "Freelancer", "Approve Maelis", "Cancel"]);
    expect(payloadText(view)).toContain("Joins Weekend Raid as a Trial");
    expect(approve(view).disabled).toBe(false);
  });

  it("a Freelancer: no teams, however many the guild has, and what it means", () => {
    for (const teams of [[], [TEAMS[0]!], TEAMS]) {
      const view = draw({ place: "FREE_LANCER", team: null }, teams, { commitment: "WHEN_FREE" });
      expect(labels(view)).toEqual(["Raider", "Trial", "✓ Freelancer", "Approve Maelis", "Cancel"]);
      expect(payloadText(view)).toContain("Wants to join as a Freelancer");
      expect(payloadText(view)).toContain("In the guild, on no team. They can sign up for any raid.");
      expect(approve(view).disabled).toBe(false);
    }
  });

  it("no teams: a Raider or Trial can't be approved yet, and it says what to do", () => {
    const view = draw({ place: "TRIAL", team: null }, []);
    expect(payloadText(view)).toContain("This guild has no team yet. Add one on the website, or approve them as a Freelancer.");
    expect(approve(view).disabled).toBe(true);
  });

  it("escapes names, and never pings", () => {
    const teams = [team(9, "[Click](https://x.example)"), team(8, "*Alt*")];
    const view = draw({ place: "RAIDER", team: teams[0]!.id }, teams, { name: "**Boo**" });
    expect(payloadText(view)).toContain("\\*\\*Boo\\*\\*");
    expect(payloadText(view)).toContain("\\[Click\\]");
    expect(view.allowedMentions).toEqual({ parse: [] });
  });

  it.each([1, 5, 10, 19, 20])("%i teams stay within 40 components and 100-character ids, for every place", (n) => {
    const teams = Array.from({ length: n }, (_, i) => team(i + 1));
    for (const pick of [{ place: "TRIAL", team: teams[n - 1]!.id }, { place: "RAIDER", team: null }, { place: "FREE_LANCER", team: null }] as bot.Pick[]) {
      const view = draw(pick, teams, { notice: "A notice" });
      expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
      for (const b of buttonLabels(view)) expect(b.id.length).toBeLessThanOrEqual(100);
      expect(labels(view).filter((l) => /Team \d/.test(l))).toHaveLength(pick.place === "FREE_LANCER" || n === 1 ? 0 : n);
    }
  });

  it("above 20 teams: no team boxes; a Raider or Trial is approved on the website, a Freelancer still here", () => {
    const teams = Array.from({ length: 21 }, (_, i) => team(i + 1));
    const trial = draw({ place: "TRIAL", team: teams[0]!.id }, teams);
    expect(labels(trial)).toEqual(["Raider", "✓ Trial", "Freelancer", "Approve Maelis", "Cancel"]);
    expect(payloadText(trial)).toContain("To pick a team, approve on the website.");
    // The id never carries a team it can't show, so Approve has none to send.
    expect(bot.decodeState(bot.parsePickerId(approve(trial).id)!.state, teams)).toEqual({ place: "TRIAL", team: null });
    expect(approve(draw({ place: "FREE_LANCER", team: null }, teams)).disabled).toBe(false);
  });
});

describe("the ids", () => {
  it("carry the pick, so every tap redraws from the id alone", () => {
    for (const pick of [{ place: "TRIAL", team: IDS[2]! }, { place: "RAIDER", team: null }, { place: "FREE_LANCER", team: null }] as bot.Pick[]) {
      for (const b of buttonLabels(draw(pick))) {
        expect(b.id.startsWith("rc-req:e"), b.id).toBe(true);
        const parsed = bot.parsePickerId(b.id)!;
        expect(parsed, b.id).toMatchObject({ memberId: MEMBER, fp: bot.fingerprint(TEAMS) });
        expect(parsed.old).toBeUndefined();
        expect(bot.decodeState(parsed.state, TEAMS)).toEqual(pick);
      }
    }
  });

  it("a team's tap is by id order, so a rename never moves a pick", () => {
    const weekend = buttonLabels(draw({ place: "TRIAL", team: null })).find((b) => b.label === "Weekend Raid")!.id;
    const renamed = TEAMS.map((t) => (t.name === "Weekend Raid" ? { ...t, name: "Aardvark Raid" } : t));
    const parsed = bot.parsePickerId(weekend)!;
    expect(bot.fingerprint(renamed)).toBe(parsed.fp);
    expect(bot.applyTap(bot.decodeState(parsed.state, renamed)!, parsed.tap, renamed).team).toBe(team(3).id);
  });

  it("the teams changing changes the fingerprint", () => {
    expect(bot.fingerprint([...TEAMS, team(4)])).not.toBe(bot.fingerprint(TEAMS));
    expect(bot.fingerprint([...TEAMS].reverse())).toBe(bot.fingerprint(TEAMS));
  });

  it("the older pickers' ids (b, and c with Pick now or Decide later) parse as old, so a press redraws from the start", () => {
    for (const tap of ["n", "ok", "t", "0", "x"]) expect(bot.parsePickerId(`rc-req:b${tap}:${MEMBER}:1:t0:abcdef`)?.old).toBe(true);
    for (const tap of ["n", "l", "p", "ok", "f", "19"]) expect(bot.parsePickerId(`rc-req:c${tap}:${MEMBER}:1:fN3:abcdef`)?.old).toBe(true);
  });

  it.each([
    `rc-req:eq:${MEMBER}:1:t0:abcdef`,
    "rc-req:eok:not-a-uuid:1:t0:abcdef",
    `rc-req:eok:${MEMBER}:x:t0:abcdef`,
    `rc-req:eok:${MEMBER}:1:t0:abc`,
    `rc-req:eok:${MEMBER}:1:t0:abcdef:list`,
    `rc-req:e20:${MEMBER}:1:t0:abcdef`,
    `rc-req:e:${MEMBER}:1:t0:abcdef`,
  ])("parses strictly: %s is refused", (id) => expect(bot.parsePickerId(id)).toBeUndefined());

  it("a state the picker never draws is refused: a Freelancer with a team, a team past the last, an unknown place", () => {
    for (const s of ["f0", "t3", "t20", "x0", "t", "t00", "fN0"]) expect(bot.decodeState(s, TEAMS), s).toBeUndefined();
  });
});
