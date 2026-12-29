// QA for "Pick now or Decide later": one table of rules run on both doors.
// Goes in apps/bot/test/unit/. Pick gains a mode ("now" | "later"), and each
// door gains canApprove(pick) and its payload (the bot's decision(pick, teams),
// the site's approvePayload(pick, ids)). Names are this review's proposal:
// rename to the build's, keep what they check.
import { describe, expect, it } from "vitest";

const bot = () => import("../../src/lib/approvePicker.js" as string) as Promise<any>;
const site = () => import("../../../web/client/src/requests/approveTeams.js" as string) as Promise<any>;
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const TEAMS = [
  { id: A, name: "Alt Raid" },
  { id: B, name: "Main Raid" },
];
const IDS = [A, B];
const doors = [
  ["Discord", bot, (m: any, pick: any, ids: string[]) => m.decision(pick, TEAMS.filter((t) => ids.includes(t.id)))],
  ["site", site, (m: any, pick: any, ids: string[]) => m.approvePayload(pick, ids)],
] as const;

describe.each(doors)("%s", (_door, load, payload) => {
  it.each([
    ["Raider request, 2 teams", "EVERY_RAID", IDS, { place: "TRIAL", mode: "later", teams: [] }],
    ["Raider request, 1 team", "EVERY_RAID", [B], { place: "TRIAL", mode: "now", teams: [B] }],
    ["Freelancer request, 2 teams", "WHEN_FREE", IDS, { place: "FREE_LANCER", mode: "now", teams: IDS }],
  ])("start: %s", async (_w, commitment, ids, want) => {
    const m = await load();
    const got = m.startPick(commitment, ids);
    expect({ place: got.place, mode: got.mode, teams: [...got.teams].sort() }).toEqual({ ...want, teams: [...want.teams].sort() });
  });

  it("switching place keeps the mode", async () => {
    const m = await load();
    for (const mode of ["now", "later"]) {
      for (const [from, to] of [["TRIAL", "FREE_LANCER"], ["FREE_LANCER", "RAIDER"], ["RAIDER", "TRIAL"]]) {
        expect(m.setPlace({ place: from, mode, teams: mode === "now" && from === "FREE_LANCER" ? IDS : [] }, to, IDS).mode).toBe(mode);
      }
    }
  });

  it("until the officer chooses, switching place moves to that place's start (UX)", async () => {
    const m = await load();
    const start = m.startPick("EVERY_RAID", IDS);
    expect(start.mode).toBe("later");
    expect(m.setPlace(start, "FREE_LANCER", IDS)).toMatchObject({ mode: "now", teams: IDS });
    const chosen = m.setMode(start, "later", IDS);
    expect(m.setPlace(chosen, "FREE_LANCER", IDS).mode).toBe("later");
  });

  it("to Freelancer on Pick now selects every team; back keeps one only when one was selected", async () => {
    const m = await load();
    expect(m.setPlace({ place: "TRIAL", mode: "now", teams: [B] }, "FREE_LANCER", IDS).teams.sort()).toEqual(IDS);
    expect(m.setPlace({ place: "FREE_LANCER", mode: "now", teams: IDS }, "RAIDER", IDS).teams).toEqual([]);
    expect(m.setPlace({ place: "FREE_LANCER", mode: "now", teams: [A] }, "RAIDER", IDS).teams).toEqual([A]);
  });

  it("Approve is disabled only on Pick now with no team, for a Raider or Trial", async () => {
    const m = await load();
    expect(m.canApprove({ place: "RAIDER", mode: "now", teams: [] })).toBe(false);
    expect(m.canApprove({ place: "TRIAL", mode: "now", teams: [] })).toBe(false);
    expect(m.canApprove({ place: "TRIAL", mode: "now", teams: [A] })).toBe(true);
    expect(m.canApprove({ place: "TRIAL", mode: "later", teams: [] })).toBe(true);
    expect(m.canApprove({ place: "FREE_LANCER", mode: "later", teams: [] })).toBe(true);
  });

  it.each([
    ["Raider, Decide later", { place: "RAIDER", mode: "later", teams: [] }, IDS, {}],
    ["Raider, Pick now on Main Raid", { place: "RAIDER", mode: "now", teams: [B] }, IDS, { teamId: B }],
    ["Trial, Decide later with a team left over from Pick now", { place: "TRIAL", mode: "later", teams: [B] }, IDS, {}],
    ["Freelancer, Decide later", { place: "FREE_LANCER", mode: "later", teams: [] }, IDS, { teams: "later" }],
    ["Freelancer, Decide later with teams left over", { place: "FREE_LANCER", mode: "later", teams: IDS }, IDS, { teams: "later" }],
    ["Freelancer, Pick now, every team", { place: "FREE_LANCER", mode: "now", teams: IDS }, IDS, { teams: "all" }],
    ["Freelancer, Pick now, one team", { place: "FREE_LANCER", mode: "now", teams: [B] }, IDS, { teams: [B] }],
    ["Freelancer, no teams in the guild", { place: "FREE_LANCER", mode: "now", teams: [] }, [], { teams: "all" }],
  ])("sends: %s", async (_w, pick, ids, want) => {
    const m = await load();
    const got = payload(m, pick, ids);
    expect({ teamId: undefined, teams: undefined, ...got, ...(got?.teamId === null ? { teamId: undefined } : {}) }).toEqual({ teamId: undefined, teams: undefined, ...want });
  });
});
