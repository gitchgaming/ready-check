import { describe, expect, it } from "vitest";
import {
  InvalidCharacterName,
  InvalidCharacterSpecs,
  NAME_LETTERS as LETTERS_TEXT,
  characterNameKey,
  cleanCharacterName,
  cleanSpecs,
} from "@ready-check/core/characters.js";
import { SPECS } from "@ready-check/core/specs.js";

// E1: a character's name parts and specs, as core cleans them. Letters are
// an explicit list (NAME_LETTERS: A–Z, a–z and the Western accented letters
// of Latin-1 and Latin Extended-A, less a few look-alikes), never "the Latin
// script". Each part is 2 to 12 letters after NFC, stored in the game's
// form (first letter capital, the rest lower case). The key lower-cases the
// full name, so capitals clash and accents don't.

function nameRule(raw: unknown, field: "first" | "last" = "first"): string {
  try {
    cleanCharacterName(raw, field);
  } catch (err) {
    expect(err).toBeInstanceOf(InvalidCharacterName);
    const e = err as InvalidCharacterName;
    expect(e.field).toBe(field);
    return e.rule;
  }
  return "accepted";
}

/** NAME_LETTERS as a set of its letters (core exports it as one string). */
const NAME_LETTERS = new Set([...LETTERS_TEXT]);

const cp = (...points: number[]) => String.fromCodePoint(...points);

describe("NAME_LETTERS", () => {
  it("holds A–Z, a–z and the Western accented letters", () => {
    for (const ch of [..."ABCXYZabcxyz", "À", "Ö", "Ø", "ö", "ø", "ÿ", "ß", "Æ", "ñ", "Ł", "Œ", "Š", "ž", "Ā"]) {
      expect(NAME_LETTERS.has(ch), ch).toBe(true);
    }
  });

  it("leaves out ×, ÷ and the look-alikes the contract names", () => {
    const out = [0xd7, 0xf7, 0x130, 0x131, 0x132, 0x133, 0x138, 0x13f, 0x140, 0x149, 0x17f];
    for (const point of out) expect(NAME_LETTERS.has(cp(point)), point.toString(16)).toBe(false);
  });

  it("holds only single code points, and nothing outside U+0041–U+017F", () => {
    for (const ch of NAME_LETTERS) {
      expect([...ch]).toHaveLength(1);
      const point = ch.codePointAt(0)!;
      expect(point >= 0x41 && point <= 0x17f, point.toString(16)).toBe(true);
      expect(/\p{L}/u.test(ch), point.toString(16)).toBe(true);
    }
  });
});

describe("cleanCharacterName: accepted", () => {
  it.each([
    ["Thrallgrim", "Thrallgrim"],
    ["Zul", "Zul"],
    ["Ky", "Ky"],
    ["Arthás", "Arthás"],
    ["Menethîl", "Menethîl"],
    ["Zül", "Zül"],
    ["Æsir", "Æsir"],
    ["Straße", "Straße"],
    ["Ñoño", "Ñoño"],
    ["Abcdefghijkl", "Abcdefghijkl"], // 12 letters
  ])("%s", (raw, stored) => {
    expect(cleanCharacterName(raw, "first")).toBe(stored);
  });

  it("trims outer spaces", () => {
    expect(cleanCharacterName("  Zul \t", "first")).toBe("Zul");
  });

  it("stores the game's form: first letter capital, the rest lower case", () => {
    expect(cleanCharacterName("zul", "first")).toBe("Zul");
    expect(cleanCharacterName("KY", "last")).toBe("Ky");
    expect(cleanCharacterName("tHRALLGRIM", "first")).toBe("Thrallgrim");
    expect(cleanCharacterName("éclair", "first")).toBe("Éclair");
    expect(cleanCharacterName("ÆSIR", "first")).toBe("Æsir");
  });

  it("keeps a first letter whose capital isn't one allowed letter (ß)", () => {
    // "ß".toUpperCase() is "SS": two letters, so ß stays as typed.
    expect(cleanCharacterName("ßtar", "first")).toBe("ßtar");
  });

  it("stores NFC: the NFD spelling of Zül stores the same as the NFC one", () => {
    const nfd = "Zu\u0308l";
    expect(nfd).not.toBe("Zül");
    expect(cleanCharacterName(nfd, "first")).toBe("Zül");
    expect(cleanCharacterName(nfd, "first").normalize("NFC")).toBe(cleanCharacterName(nfd, "first"));
  });

  it("counts letters after NFC: an NFD 12-letter name with accents fits", () => {
    const twelve = "Zu\u0308lzu\u0308lzu\u0308lzu\u0308l"; // 16 code points in NFD, 12 in NFC
    expect(cleanCharacterName(twelve, "first")).toBe("Zülzülzülzül");
  });
});

describe("cleanCharacterName: refused", () => {
  it.each([
    ["one letter", "Z", "length"],
    ["13 letters", "Abcdefghijklm", "length"],
    ["empty", "", "length"],
    ["only spaces", "   ", "length"],
  ])("%s", (_, raw, rule) => {
    expect(nameRule(raw)).toBe(rule);
  });

  it("refuses a space inside one part as 'space', so /join can point at the other box", () => {
    expect(nameRule("Zul Ky")).toBe("space");
    expect(nameRule("Zul\u00a0Ky")).toBe("space"); // a no-break space
    expect(nameRule("Zul\tKy")).toBe("space");
    expect(nameRule("Zul\nKy")).toBe("space");
  });

  it.each([
    ["digits", "Thrall2"],
    ["an apostrophe", "Zul'jin"],
    ["a hyphen", "Zul-jin"],
    ["a dot", "Zul.jin"],
    ["an underscore", "Zul_jin"],
    ["×", "Zul×ky"],
    ["÷", "Zul÷ky"],
    ["emoji", "Zul😀"],
    ["NUL", "Zul\u0000"],
  ])("refuses %s as 'letters'", (_, raw) => {
    expect(nameRule(raw)).toBe("letters");
  });

  it.each([
    ["Cyrillic а", "Thr\u0430ll"],
    ["Cyrillic Т", "\u0422hrall"],
    ["Greek ο", "Thr\u03bfll"],
    ["fullwidth Ａ", "\uff21rthas"],
    ["fullwidth ｂ", "A\uff42"],
    ["small capital ᴀ", "Thr\u1d00ll"],
    ["small capital ʀ", "Th\u0280all"],
    ["small capital ꜰ", "\ua730ara"],
    ["IPA ɑ", "Thr\u0251ll"],
    ["IPA ɡ", "\u0261rom"],
    ["ligature ﬀ", "Ra\ufb00a"],
    ["ligature ﬁ", "\ufb01ra"],
    ["digraph ǅ", "\u01c5ara"],
    ["digraph Ǆ", "\u01c4ara"],
    ["ª", "\u00aaba"],
    ["º", "\u00baba"],
    ["click ǀ", "\u01c0ara"],
    ["ꝏ", "B\ua74f"],
    ["Roman numeral Ⅻ", "Ka\u216b"],
    ["dotless ı", "Kır"],
    ["dotted İ", "İra"],
    ["long s ſ", "Kaſ"],
    ["Cherokee Ꭺ", "\u13aaron"],
  ])("refuses the look-alike %s", (_, raw) => {
    expect(nameRule(raw)).toBe("letters");
  });

  it.each([
    ["zero-width space", "Zul\u200bky"],
    ["zero-width joiner", "Zul\u200dky"],
    ["zero-width non-joiner", "Zul\u200cky"],
    ["word joiner", "Zul\u2060ky"],
    ["BOM", "Zul\ufeffky"],
    ["soft hyphen", "Zul\u00adky"],
    ["left-to-right mark", "Zul\u200eky"],
    ["right-to-left override", "Zul\u202eky"],
    ["bidi isolate", "Zul\u2066ky"],
  ])("refuses a hidden character: %s", (_, raw) => {
    expect(nameRule(raw)).toBe("letters");
  });

  it("never stores a hidden character, even at the edges (trim may drop a BOM, or the rule refuses it)", () => {
    for (const raw of ["\ufeffZulky", "Zulky\ufeff", "\u200bZulky", "Zulky\u202e"]) {
      let stored: string | undefined;
      try {
        stored = cleanCharacterName(raw, "first");
      } catch (err) {
        expect(err).toBeInstanceOf(InvalidCharacterName);
      }
      if (stored !== undefined) expect([...stored].every((ch) => NAME_LETTERS.has(ch)), JSON.stringify(raw)).toBe(true);
    }
  });

  it("refuses a combining mark that doesn't compose (q with a diaeresis)", () => {
    const q = "Zuq\u0308";
    expect(q.normalize("NFC")).toBe(q);
    expect(nameRule(q)).toBe("letters");
  });

  it("refuses a combining mark on its own", () => {
    expect(nameRule("\u0301Zul")).toBe("letters");
  });

  it.each([undefined, null, 12, ["Zul"], { toString: () => "Zul" }])("refuses a value that isn't a string: %s", (raw) => {
    expect(nameRule(raw)).not.toBe("accepted");
  });

  it("names the field it was given", () => {
    expect(nameRule("Z", "last")).toBe("length");
    expect(nameRule("Zul ky", "last")).toBe("space");
  });

  it("never puts the value in the error", () => {
    const secret = "Lars\u202eevil";
    for (const field of ["first", "last"] as const) {
      try {
        cleanCharacterName(secret, field);
        throw new Error("accepted");
      } catch (err) {
        const text = `${(err as Error).message} ${String(err)} ${JSON.stringify(err)} ${(err as Error).stack ?? ""}`;
        expect(text).not.toContain("Lars");
        expect(text).not.toContain("evil");
      }
    }
  });
});

describe("characterNameKey", () => {
  it("joins the parts with one space, in lower case", () => {
    expect(characterNameKey("Zul", "Ky")).toBe("zul ky");
  });

  it("makes capitals clash", () => {
    expect(characterNameKey("Zul", "Ky")).toBe(characterNameKey("ZUL", "kY"));
  });

  it("keeps accents apart", () => {
    expect(characterNameKey("Zül", "Ky")).not.toBe(characterNameKey("Zul", "Ky"));
    expect(characterNameKey("Arthás", "Ky")).not.toBe(characterNameKey("Arthas", "Ky"));
  });

  it("gives NFC and NFD the same key", () => {
    expect(characterNameKey("Zu\u0308l", "Ky")).toBe(characterNameKey("Zül", "Ky"));
    expect(characterNameKey("ZU\u0308L", "KY")).toBe(characterNameKey("zül", "ky"));
  });

  it("keeps ß apart from ss, on purpose (toLowerCase, not case folding)", () => {
    expect(characterNameKey("Straße", "Ky")).not.toBe(characterNameKey("Strasse", "Ky"));
    expect(characterNameKey("STRASSE", "Ky")).toBe(characterNameKey("Strasse", "Ky"));
  });

  it("doesn't let the parts' boundary blur: 'Ab Cde' and 'Abc De' differ", () => {
    expect(characterNameKey("Ab", "Cde")).not.toBe(characterNameKey("Abc", "De"));
  });

  it("agrees with the stored form of whatever capitals were typed", () => {
    const stored = (f: string, l: string) => characterNameKey(cleanCharacterName(f, "first"), cleanCharacterName(l, "last"));
    expect(stored("zul", "KY")).toBe(stored("ZUL", "ky"));
    expect(stored("Zu\u0308l", "ky")).toBe(stored("zÜl", "KY"));
  });
});

describe("cleanSpecs", () => {
  function reason(wowClass: unknown, specs: { main?: unknown; off?: unknown }): string {
    try {
      cleanSpecs(wowClass as never, specs);
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidCharacterSpecs);
      return (err as InvalidCharacterSpecs).reason;
    }
    return "accepted";
  }

  it("returns the main spec with its role", () => {
    expect(cleanSpecs("SHAMAN", { main: "Restoration" })).toEqual([{ spec: "Restoration", role: "HEALER", slot: "MAIN" }]);
  });

  it("returns an off-spec with its own role", () => {
    expect(cleanSpecs("WARRIOR", { main: "Fury", off: "Protection" })).toEqual([
      { spec: "Fury", role: "DAMAGE", slot: "MAIN" },
      { spec: "Protection", role: "TANK", slot: "OFF" },
    ]);
  });

  it("allows Feral (bear) and Feral (cat) together on one druid", () => {
    expect(cleanSpecs("DRUID", { main: "Feral (bear)", off: "Feral (cat)" }).map((s) => s.role)).toEqual(["TANK", "DAMAGE"]);
  });

  it("accepts every spec of every class as a main", () => {
    for (const [wowClass, specs] of Object.entries(SPECS)) {
      for (const { spec, role } of specs) {
        expect(cleanSpecs(wowClass as never, { main: spec })).toEqual([{ spec, role, slot: "MAIN" }]);
      }
    }
  });

  it.each([
    ["class-unknown", "DEATHKNIGHT", { main: "Frost" }],
    ["class-unknown", "warrior", { main: "Arms" }],
    ["class-unknown", "toString", { main: "Arms" }],
    ["class-unknown", "__proto__", { main: "Arms" }],
    ["class-unknown", undefined, { main: "Arms" }],
    ["main-missing", "WARRIOR", {}],
    ["main-missing", "WARRIOR", { main: "" }],
    ["main-missing", "WARRIOR", { main: null }],
    ["main-not-in-class", "WARRIOR", { main: "Holy" }],
    ["main-not-in-class", "WARRIOR", { main: "arms" }],
    ["main-not-in-class", "DRUID", { main: "Feral" }],
    ["off-not-in-class", "WARRIOR", { main: "Arms", off: "Holy" }],
    ["off-same-as-main", "WARRIOR", { main: "Arms", off: "Arms" }],
  ])("refuses with %s: %s %j", (expected, wowClass, specs) => {
    expect(reason(wowClass, specs)).toBe(expected);
  });

  it("treats a null off-spec as none", () => {
    expect(cleanSpecs("MAGE", { main: "Frost", off: null })).toHaveLength(1);
  });
});
