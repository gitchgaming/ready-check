import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { text } from "../../client/src/text.js";

// D4's pages: every sentence they show is in text.ts, and no component
// writes English of its own.

const CLIENT = fileURLToPath(new URL("../../client/src/", import.meta.url));

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") {
    const f = value as (...a: unknown[]) => unknown;
    return [f("X"), f(5), f(5, "X")].filter((o): o is string => typeof o === "string");
  }
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}
const all = strings(text);

describe("text.ts", () => {
  it.each([
    "You were signed out. Your access to Ready Check changed, or your session ended.",
    "Raider and officer pages come next.",
    "Deleted role",
    "Guild setup is coming soon. You'll set up your guild here.",
    "No guild set up yet.",
    "Ready Check isn't open yet",
    "Ready Check is being rebuilt. Raids and call-outs are paused for now.",
    "Officer? Ask your guild leader to map the Officer role.",
    "Ready Check is starting up. Try again in a minute.",
  ])("has %j", (sentence) => {
    expect(all.some((s) => s.includes(sentence))).toBe(true);
  });

  it("says how long to wait when busy", () => {
    expect(all.some((s) => /Ready Check is busy\. Try again in 5 seconds\./.test(s))).toBe(true);
  });
});

describe("the pages' components", () => {
  const files = readdirSync(CLIENT).filter((f) => f.endsWith(".tsx"));

  it.each(files)("%s writes no words of its own", (file) => {
    const source = readFileSync(join(CLIENT, file), "utf8")
      .replace(/\/\/.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    // Text between JSX tags, and string props people read.
    const between = [...source.matchAll(/>\s*([^<>{}\n]*[A-Za-z]{2,}[^<>{}\n]*)\s*</g)].map((m) => m[1]!.trim());
    const props = [...source.matchAll(/\b(?:aria-label|title|alt|placeholder)="([^"]*[A-Za-z][^"]*)"/g)].map((m) => m[1]!);
    expect([...between, ...props]).toEqual([]);
  });
});
