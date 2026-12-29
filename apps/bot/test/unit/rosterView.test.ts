import { describe, expect, it } from "vitest";
import type { RosterEntry } from "@ready-check/core/teams.js";
import { FREELANCERS_LINE, PAGE_TEXT_MAX, alsoOnLine, altLine, limitedLine, rolesLine, rosterMessage, rosterPages, summaryLine, trialWeek } from "../../src/lib/rosterView.js";
import { text } from "../../../web/client/src/text.js";
import * as site from "../../../web/client/src/roster/wording.js";

// E6.2: /roster's drawing. The words match the site's for the same inputs;
// pages stay within Discord's limits and a group running on repeats its heading.

const team = { id: "00000000-0000-4000-8000-000000000001", name: "Main Raid", guildName: "Ascend", counts: { raiders: 120, trials: 0, freelancers: 0 } };
const person = (i: number, alts = 1): RosterEntry => ({
  teamMemberId: `tm-${i}`,
  guildFreelancerId: null,
  version: 1,
  personId: `p-${i}`,
  displayName: `Person ${i}`,
  type: "RAIDER",
  freelancer: false,
  alsoOn: [],
  limitedTo: null,
  addedAt: new Date("2026-12-01T00:00:00Z"),
  reviewBy: null,
  reviewDue: false,
  characters: [
    { id: `c-${i}`, firstName: `Name${String(i).padStart(3, "0")}`, lastName: "Longsurname", class: "PALADIN", main: "Protection", off: "Holy", mainRole: "TANK", offRole: "HEALER", isMain: true },
    ...Array.from({ length: alts }, (_, a) => ({ id: `c-${i}-${a}`, firstName: `Alt${a}`, lastName: "Longersurname", class: "MAGE" as const, main: "Frost", off: null, mainRole: "DAMAGE" as const, offRole: null, isMain: false })),
  ],
});

// Feature 3: the guild's Freelancers, last on every team, in the site's words.
describe("guild Freelancers", () => {
  const freelancer = (i: number): RosterEntry => ({
    ...person(i, 1),
    teamMemberId: null,
    guildFreelancerId: `gf-${i}`,
    type: "FREE_LANCER",
    freelancer: true,
    characters: person(i, 1).characters.map((c) => ({ ...c, isMain: false, mainRole: "HEALER" as const })),
  });

  it("come last, under 'Freelancers (n)' and the site's line, and aren't counted in the roles", () => {
    const entries = [person(1, 0), { ...person(2, 0), alsoOn: [{ type: "RAIDER" as const, teamName: "Alt Raid", mainName: "Healbot Stormborn" }] }, freelancer(3), freelancer(4)];
    const [page] = rosterPages({ ...team, counts: { raiders: 2, trials: 0, freelancers: 2 } }, entries, new Date());
    expect(page).toContain(`**Freelancers (2)**\n${FREELANCERS_LINE}`);
    expect(page!.indexOf("Name003")).toBeGreaterThan(page!.indexOf("Name002"));
    expect(page).toContain("2 Tanks");
    expect(page).not.toContain("Healer");
    expect(page).toContain("-# Also Raider on Alt Raid (Healbot Stormborn)");
    expect(page).toContain("2 Raiders · 2 guild Freelancers");
  });

  it("say what the site says", () => {
    expect(FREELANCERS_LINE).toBe(text.roster.freelancersLine);
    for (const a of [
      { type: "RAIDER" as const, teamName: "Alt Raid", mainName: "Healbot Stormborn" },
      { type: "TRIAL" as const, teamName: "Main Raid", mainName: null },
    ]) expect(alsoOnLine(a)).toBe(site.alsoOnLine(a));
    expect(text.roster.freelancersHeading(8)).toBe("Freelancers (8)");
  });
});

describe("the same words as the site", () => {
  const counts = [
    { raiders: 34, trials: 5, freelancers: 3 },
    { raiders: 1, trials: 0, freelancers: 1 },
    { raiders: 0, trials: 0, freelancers: 0 },
  ];
  it.each(counts)("summary %j", (c) => expect(summaryLine(c, "Main Raid")).toBe(site.summaryLine(c, "Main Raid")));
  it("roles", () => {
    const roles = ["TANK", "HEALER", "HEALER", "DAMAGE", null] as const;
    expect(rolesLine([...roles])).toBe(site.rolesLine([...roles]));
  });
  it.each([0, 6, 7, 27, -1])("Trial week at day %i", (d) => {
    const start = new Date("2026-12-01T12:00:00Z");
    const now = new Date(start.getTime() + d * 86_400_000);
    expect(trialWeek(start, now)).toBe(site.trialWeek(start, now));
  });
  it.each([false, true])("alt line, full main name %s", (fullMain) => {
    const alt = { firstName: "Shieldy", lastName: "Shieldheart" };
    const main = { firstName: "Mirabel", lastName: "Dawnsong" };
    expect(altLine(alt, main, { className: "Warrior", fullMain })).toBe(site.altLine(alt, main, { className: "Warrior", fullMain }));
  });
});

describe("pages", () => {
  const entries = Array.from({ length: 120 }, (_, i) => person(i, 2));
  const pages = rosterPages(team, entries, new Date());

  it("keep within the text limit with the footer, and repeat a running group's heading", () => {
    expect(pages.length).toBeGreaterThan(2);
    for (const p of pages) expect(p.length + 64).toBeLessThanOrEqual(PAGE_TEXT_MAX);
    expect(pages[1]).toContain("**Raiders (continued)**");
  });

  it("never split a person from their alts", () => {
    for (const p of pages) expect(p.split("\n\n").at(-1)!.split("\n").find((l) => !l.startsWith("**Raiders"))?.startsWith("↳")).toBe(false);
  });

  it("give every control its own id, with Previous and Next disabled at the ends, and clamp a page past the end", () => {
    const first = rosterMessage(team, entries, 0, new Date());
    const json = JSON.stringify(first.components.map((c) => c.toJSON()));
    const ids = [...json.matchAll(/"custom_id":"([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    const buttons = (m: ReturnType<typeof rosterMessage>) =>
      (JSON.parse(JSON.stringify(m.components.map((c) => c.toJSON()))) as { components?: { components?: { custom_id: string; disabled?: boolean }[] }[] }[])
        .flatMap((c) => c.components ?? [])
        .flatMap((r) => r.components ?? []);
    const disabled = (m: ReturnType<typeof rosterMessage>, action: string) => buttons(m).find((b) => b.custom_id.startsWith(`rc-roster:${action}:`))?.disabled === true;
    expect(disabled(first, "prev")).toBe(true);
    expect(disabled(first, "next")).toBe(false);
    const end = rosterMessage(team, entries, pages.length - 1, new Date());
    expect(disabled(end, "next")).toBe(true);
    expect(rosterMessage(team, entries, 99, new Date()).page).toBe(pages.length - 1);
  });
});

describe("an empty team", () => {
  it("escapes the team's name in the empty line, as in the heading", () => {
    const [page] = rosterPages({ ...team, name: "*Alt_Raid*", counts: { raiders: 0, trials: 0, freelancers: 0 } }, [], new Date());
    expect(page).toContain("No one on \\*Alt\\_Raid\\* yet.");
    expect(page).not.toContain("No one on *Alt_Raid* yet.");
  });
});

describe("a limited Freelancer's teams (the team limit)", () => {
  it("reads the same on both doors for one, two and three teams", () => {
    for (const teams of [["Main Raid"], ["Alt Raid", "Main Raid"], ["A Team", "B Team", "C Team"]]) {
      expect(limitedLine(teams)).toBe(site.limitedLine(teams));
    }
    expect(limitedLine(["Main Raid"])).toBe("Freelancer · Main Raid only");
    expect(limitedLine(["Alt Raid", "Main Raid"])).toBe("Freelancer · Alt Raid and Main Raid only");
    expect(limitedLine(["A Team", "B Team", "C Team"])).toBe("Freelancer · A Team, B Team and C Team only");
  });
});

describe("the limit line on Discord escapes team names", () => {
  it("never formats a team name as markdown or a masked link", () => {
    const e: RosterEntry = { ...person(1), type: "FREE_LANCER", freelancer: true, teamMemberId: null, limitedTo: ["[Main](https://x.example)", "*Alt*"] };
    const text = JSON.stringify(rosterPages(team, [e], new Date()));
    expect(text).toContain("\\\\[Main\\\\]");
    expect(text).toContain("\\\\*Alt\\\\*");
  });
});
