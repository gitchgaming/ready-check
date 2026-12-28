// Freelancer follow-ups (from the PR 86 reviews): an approval that meets a
// main already used on another team is refused with a code that says what to
// do, never "Something went wrong" (bad_request).
import { beforeEach, expect, it } from "vitest";
import { decisionRefusal } from "@ready-check/core/joins.js";
import { MainElsewhere } from "@ready-check/core/teams.js";
import { makeCharacter, makePerson, resetForever } from "../../../../../test/forever.js";

beforeEach(resetForever);

it("MainElsewhere is main_elsewhere, with the character's full name and the team", async () => {
  const p = await makePerson();
  const c = await makeCharacter(p, { firstName: "Healbot", lastName: "Stormborn" });
  expect(await decisionRefusal(new MainElsewhere(c.id, "Alt Raid"))).toEqual({ code: "main_elsewhere", main: "Healbot Stormborn", team: "Alt Raid" });
});

it("without the character, it still names the team", async () => {
  expect(await decisionRefusal(new MainElsewhere("00000000-0000-0000-0000-000000000000", "Alt Raid"))).toEqual({ code: "main_elsewhere", team: "Alt Raid" });
});
