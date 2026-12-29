// QA for E6.3: every decision refusal has a code in core and the same
// sentence on both doors. Goes in apps/web/test/unit/. Names are a guess
// (core DECISION_REFUSALS; site text.requests.refusal; bot REQ_TEXT.refusal);
// rename to the build's, keep the cases.
import { describe, expect, it } from "vitest";
import { DECISION_REFUSALS } from "@ready-check/core/joins.js";
import { text } from "../../client/src/text.js";
import { REQ_TEXT } from "../../../bot/src/interactions/joinRequests.js";

const CONTRACT_CODES = [
  "already_decided",
  "auto_approved",
  "withdrew",
  "no_longer_waiting",
  "replaced",
  "not_in_server",
  "own_request",
  "team_removed",
  "already_on_team",
  "no_characters",
  // Feature 3 (guild-freelancers-contract.md): approving as Freelancer names no team.
  "freelancer_no_team",
  // Freelancer follow-ups (from the PR 86 reviews): a main used on another team, said plainly.
  "main_elsewhere",
  "bad_reason",
  "bad_request",
  // The plan's switches: approving as a Freelancer while they're switched off.
  "feature_off",
] as const;

const site = (code: string, by?: string, status?: string) => (text.requests.refusal as any)(code, { by, status });
const bot = (code: string, by?: string, status?: string) => (REQ_TEXT.refusal as any)(code, { by, status });

describe("decision refusals", () => {
  it("core lists every code the contract names", () => {
    expect([...DECISION_REFUSALS].sort()).toEqual([...CONTRACT_CODES].sort());
  });

  it.each(CONTRACT_CODES)("%s has a sentence, the same on the site and in Discord", (code) => {
    const s = site(code, "Mirabel", "APPROVED");
    expect(typeof s).toBe("string");
    expect(s.length).toBeGreaterThan(0);
    expect(s).toBe(bot(code, "Mirabel", "APPROVED"));
  });

  it.each([
    ["already_decided", "Mirabel", "APPROVED", "Mirabel already approved them."],
    ["already_decided", "Mirabel", "DECLINED", "Mirabel already declined them."],
    ["already_decided", undefined, "APPROVED", "An officer already approved them."],
    ["already_decided", undefined, "DECLINED", "An officer already declined them."],
    ["auto_approved", undefined, undefined, "They were approved automatically."],
    ["withdrew", undefined, undefined, "They withdrew their request."],
    ["no_longer_waiting", undefined, undefined, "They're no longer waiting to join."],
  ])("%s by %s (%s) reads %j on both doors", (code, by, status, words) => {
    expect(site(code, by, status)).toBe(words);
    expect(bot(code, by, status)).toBe(words);
  });

  it("a name with Markdown isn't formatted in Discord", () => {
    expect(bot("already_decided", "**Bold**_x_", "APPROVED")).not.toMatch(/(^|[^\\])\*\*Bold/);
  });

  it("main_elsewhere names the character and the team, and says what to do, on both doors", () => {
    const words = "Healbot Stormborn is already the main on Alt Raid. Approve with Decide later, then place them with another character.";
    expect((text.requests.refusal as any)("main_elsewhere", { main: "Healbot Stormborn", team: "Alt Raid" })).toBe(words);
    expect((REQ_TEXT.refusal as any)("main_elsewhere", { main: "Healbot Stormborn", team: "Alt Raid" })).toBe(words);
    expect((REQ_TEXT.refusal as any)("main_elsewhere", { main: "A", team: "**Raid**" })).not.toMatch(/(^|[^\\])\*\*Raid/);
  });
});
