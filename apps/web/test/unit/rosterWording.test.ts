import { describe, expect, it } from "vitest";
import { altLine, rolesLine } from "../../client/src/roster/wording.js";
import { text } from "../../client/src/text.js";

// E6.1 after the reviews: role counts, the alt's class, the full main name where first names clash, "off-spec".

describe("roles line", () => {
  it.each([
    [["TANK", "HEALER", "HEALER", "DAMAGE", null], "1 Tank · 2 Healers · 1 Damage"],
    [["DAMAGE", "DAMAGE"], "2 Damage"],
    [[], ""],
  ] as const)("%j", (roles, line) => expect(rolesLine([...roles])).toBe(line));
});

describe("alt line", () => {
  const alt = { firstName: "Shieldy", lastName: "Shieldheart" };
  const main = { firstName: "Mirabel", lastName: "Dawnsong" };
  it("names the alt's class", () => expect(altLine(alt, main, { className: "Warrior" })).toBe("Shieldy Shieldheart · Warrior, alt of Mirabel"));
  it("uses the main's full name where two mains share a first name", () =>
    expect(altLine(alt, main, { className: "Warrior", fullMain: true })).toBe("Shieldy Shieldheart · Warrior, alt of Mirabel Dawnsong"));
});

it("calls the off-spec an off-spec", () => expect(text.roster.specs("Paladin", "Protection", "Holy")).toBe("Paladin · Protection · off-spec Holy"));
