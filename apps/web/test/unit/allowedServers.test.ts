import { describe, expect, it } from "vitest";
import { allowedServerIds } from "../../src/config.js";

// D4: ALLOWED_SERVER_IDS lists the Discord servers whose owners and officers
// may use the site. Unset means nobody; anything malformed stops the parse
// (and the site then starts with nobody allowed).

const A = "111111111111111111";
const B = "222222222222222222";

describe("allowedServerIds", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["only spaces and commas", " , ,  "],
  ])("is empty when %s", (_what, value) => {
    expect(allowedServerIds(value === undefined ? {} : { ALLOWED_SERVER_IDS: value })).toEqual([]);
  });

  it.each([
    ["one id", A, [A]],
    ["commas", `${A},${B}`, [A, B]],
    ["spaces", `${A} ${B}`, [A, B]],
    ["commas and spaces", ` ${A} ,  ${B} `, [A, B]],
    ["newlines and tabs", `${A}\n\t${B}`, [A, B]],
    ["a duplicate", `${A},${B},${A}`, [A, B]],
    ["17 and 20 digits", "12345678901234567,12345678901234567890", ["12345678901234567", "12345678901234567890"]],
  ])("reads %s", (_what, value, expected) => {
    expect(allowedServerIds({ ALLOWED_SERVER_IDS: value })).toEqual(expected);
  });

  it.each([
    ["a name", "Main Server"],
    ["too short", "1234567890123456"],
    ["too long", "123456789012345678901"],
    ["a ghost id", "ghost:0b7f6c1e-3a52-4d5e-9a61-0f2d9c4b8e11"],
    ["a wildcard", "*"],
    ["a negative number", "-111111111111111111"],
    ["a decimal", "111111111111111111.0"],
    ["a mention", "<#111111111111111111>"],
    ["one bad among good ones", `${A},nope,${B}`],
    ["a semicolon list", `${A};${B}`],
  ])("throws on %s, naming the variable but not its value", (_what, value) => {
    let error: unknown;
    try {
      allowedServerIds({ ALLOWED_SERVER_IDS: value });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain("ALLOWED_SERVER_IDS");
    for (const part of value.split(/[\s,;]+/).filter((p) => p && !/^\d{17,20}$/.test(p))) {
      expect(message).not.toContain(part);
    }
  });
});
