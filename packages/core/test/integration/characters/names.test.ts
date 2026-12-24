import { describe, expect, it } from "vitest";
import {
  InvalidCharacterName,
  InvalidCharacterSpecs,
  NAME_LETTERS,
  characterNameKey,
  cleanCharacterName,
  cleanSpecs,
} from "@ready-check/core/characters.js";

// E1: the name and spec rules on their own, no database.

function rule(raw: unknown): string {
  try {
    cleanCharacterName(raw, "first");
  } catch (err) {
    expect(err).toBeInstanceOf(InvalidCharacterName);
    if (String(raw).length > 3) expect((err as Error).message).not.toContain(String(raw));
    return (err as InvalidCharacterName).rule;
  }
  throw new Error("expected a refusal");
}

describe("cleanCharacterName", () => {
  it.each([
    ["zul", "Zul"],
    ["  ky  ", "Ky"],
    ["THRALLGRIM", "Thrallgrim"],
    ["mcKay", "Mckay"],
    ["éowyn", "Éowyn"],
    ["ÆLFRED", "Ælfred"],
    ["łukasz", "Łukasz"],
    ["ßtorm", "ßtorm"],
    ["ÿves", "Ÿves"],
  ])("stores %j as %j", (raw, stored) => {
    expect(cleanCharacterName(raw, "first")).toBe(stored);
  });

  it("composes decomposed accents first (NFC)", () => {
    expect(cleanCharacterName("Zu\u0308l", "first")).toBe("Zül");
    expect(cleanCharacterName("Zu\u0308l", "first")).toHaveLength(3);
  });

  it("counts letters, not UTF-16 units: 2 to 12", () => {
    expect(rule("a")).toBe("length");
    expect(rule("")).toBe("length");
    expect(cleanCharacterName("ab", "first")).toBe("Ab");
    expect(cleanCharacterName("é".repeat(12), "first")).toBe("É" + "é".repeat(11));
    expect(rule("a".repeat(13))).toBe("length");
  });

  it("refuses a space inside a part as its own rule", () => {
    expect(rule("Zul Ky")).toBe("space");
    expect(rule("Zul\u00a0Ky")).toBe("space");
  });

  it.each(["Zul1", "Zul-Ky", "Zul'ky", "Zu.l", "Zul\u200b", "Zul\u202e", "\u0000ab"])("refuses %j as letters", (raw) => {
    expect(rule(raw)).toBe("letters");
  });

  // Look-alikes of allowed letters, from other blocks, and the Turkish dotted
  // and dotless i, which case differently.
  it.each(["Ａbc", "ᴀbc", "ʀab", "ꜰab", "ɑbc", "ɡab", "ﬀab", "ﬁab", "ǅab", "Ǆab", "ªab", "ºab", "ǀab", "ꝏab", "Ⅻab", "ıab", "İab", "ĳab", "ſab"])(
    "refuses the look-alike in %j",
    (raw) => {
      expect(rule(raw)).toBe("letters");
    },
  );

  it("refuses anything that isn't a string", () => {
    expect(rule(undefined)).toBe("letters");
    expect(rule(42)).toBe("letters");
  });

  it("names the field it refused", () => {
    expect(() => cleanCharacterName("x", "last")).toThrow(expect.objectContaining({ field: "last", rule: "length" }));
  });

  it("allows exactly the letters in NAME_LETTERS, every one of them storable", () => {
    for (const c of NAME_LETTERS) expect(cleanCharacterName(c + "a", "first").length).toBe(2);
    expect(NAME_LETTERS).not.toMatch(/[İıĲĳĸĿŀŉſ×÷]/u);
  });
});

describe("characterNameKey", () => {
  it("ignores capitals but keeps accents", () => {
    expect(characterNameKey("Zul", "Ky")).toBe(characterNameKey("ZUL", "kY"));
    expect(characterNameKey("Zül", "Ky")).not.toBe(characterNameKey("Zul", "Ky"));
  });

  it("keeps ß apart from ss, on purpose", () => {
    expect(characterNameKey("Groß", "Ky")).not.toBe(characterNameKey("Gross", "Ky"));
  });

  it("treats composed and decomposed accents as the same name", () => {
    expect(characterNameKey("Zu\u0308l", "Ky")).toBe(characterNameKey("Zül", "Ky"));
  });
});

describe("cleanSpecs", () => {
  const reason = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidCharacterSpecs);
      return (err as InvalidCharacterSpecs).reason;
    }
    throw new Error("expected a refusal");
  };

  it("gives each spec its role and slot", () => {
    expect(cleanSpecs("DRUID", { main: "Feral (bear)", off: "Feral (cat)" })).toEqual([
      { spec: "Feral (bear)", role: "TANK", slot: "MAIN" },
      { spec: "Feral (cat)", role: "DAMAGE", slot: "OFF" },
    ]);
    expect(cleanSpecs("WARRIOR", { main: "Protection" })).toHaveLength(1);
    expect(cleanSpecs("WARRIOR", { main: "Protection", off: null })).toHaveLength(1);
  });

  it("refuses each mistake with its reason", () => {
    expect(reason(() => cleanSpecs("BARD", { main: "Song" }))).toBe("class-unknown");
    expect(reason(() => cleanSpecs("toString", { main: "Song" }))).toBe("class-unknown");
    expect(reason(() => cleanSpecs("WARRIOR", {}))).toBe("main-missing");
    expect(reason(() => cleanSpecs("WARRIOR", { main: "Holy" }))).toBe("main-not-in-class");
    expect(reason(() => cleanSpecs("WARRIOR", { main: "Protection", off: "Holy" }))).toBe("off-not-in-class");
    expect(reason(() => cleanSpecs("WARRIOR", { main: "Protection", off: "Protection" }))).toBe("off-same-as-main");
  });
});
