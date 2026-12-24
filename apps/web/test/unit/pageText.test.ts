import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { text } from "../../client/src/text.js";

// D4's pages: every sentence they show is in text.ts, and no component
// writes English of its own. The sentences are the contract's, as revised
// after the UX and product reviews.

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
    "You've been signed out. Sign in again to continue.",
    "To use a different account, sign out of Discord in this browser first.",
    "Raider and officer pages come next.",
    "Unknown role",
    "Deleted, or the bot can't see it. Map a new role when guild setup arrives.",
    "Next: set up your guild here. That page is coming in the next update.",
    "No guild set up yet.",
    "Ready Check isn't open yet",
    "Ready Check is being rebuilt. Until it's back, keep calling out the way your guild does now.",
    "Raiders: there's nothing to do here yet. Your officers will announce it in Discord when it opens.",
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
