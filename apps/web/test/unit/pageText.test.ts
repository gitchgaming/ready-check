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
    "Deleted, or the bot can't see it.",
    "Next: set up your guild here",
    "No guild set up yet.",
    "Ready Check isn't open yet",
    "Ready Check is being rebuilt. Until it's back, keep calling out the way your guild does now.",
    "Raiders: there's nothing to do here yet. Your officers will announce it in Discord when it opens.",
    "Officer? Ask your guild leader to map the Officer role.",
    "Ready Check is starting up. Try again in a minute.",
    // D5, the guild setup page.
    "Ask the server owner to create the guild",
    "Everyone has this role",
    "Managed by a bot or integration",
    "Only a guild leader can map officer roles.",
    "Someone else changed this just now. Here's the latest.",
    "This role no longer exists in the server",
    "Deleted role",
    "You have this role",
    "Leading the guild yourself? Map a role you hold, and step 4 opens.",
    "including you. The server owner can map it again.",
    "You'll lose access right away and can't undo this. The server owner can map the role again.",
    "Anyone signed out by this will need to sign in again.",
    "You no longer have access, so this can't be undone here. The server owner can map the role again.",
    "Currently an Officer role. Picking it here moves it.",
    "Nobody has this role yet.",
    "Don't see your server? Ready Check must be in it, and the server must be allowed.",
    "Map a Guild Leader role in step 3. Its holders can then map officer roles.",
    "Cancel",
    "Remove",
    "Edit setup",
    // D6, live updates.
    "Updated just now",
    "A guild was updated by another officer.",
    "Live updates paused. Reconnecting…",
    "Your access changed while this page was open.",
  ])("has %j", (sentence) => {
    expect(all.some((s) => s.includes(sentence))).toBe(true);
  });

  it("says how long to wait when busy", () => {
    expect(all.some((s) => /Ready Check is busy\. Try again in 5 seconds\./.test(s))).toBe(true);
  });
});

describe("D5's counted sentences", () => {
  it("says how many people will lose access", () => {
    expect(all.some((s) => /5 people will lose access to Ready Check/.test(s))).toBe(true);
  });

  it("says how many people have a role", () => {
    expect(all.some((s) => /\b5 people\b/.test(s))).toBe(true);
  });
});

describe("the pages' components", () => {
  // Every component, in any folder (D5 adds routes and a combobox).
  const files = (readdirSync(CLIENT, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));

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
