import { commandList } from "../../src/commands/index.js";
import { describe, expect, it } from "vitest";
import { contactableIds, mentionFor } from "../../src/lib/ghostGuard.js";

// C6: a ghost is never pinged or messaged. Mentions show its name with a
// ghost mark, and every list of people to contact drops ghost ids.

const ghost = { discordId: "ghost:0b7f6c1e-3a52-4d5e-9a61-0f2d9c4b8e11", displayName: "Velenwyn" };
const real = { discordId: "100000000000000001", displayName: "Thrall" };

describe("mentionFor", () => {
  it("names a ghost with the ghost mark, never as a mention", () => {
    const text = mentionFor(ghost);
    expect(text).toBe("👻 Velenwyn");
    expect(text).not.toContain("<@");
    expect(text).not.toContain(ghost.discordId);
  });

  it("mentions a real person", () => {
    expect(mentionFor(real)).toBe("<@100000000000000001>");
  });
});

describe("contactableIds", () => {
  it("drops ghost ids and keeps real ones, in order", () => {
    expect(contactableIds([real.discordId, ghost.discordId, "100000000000000002", "ghost:x"])).toEqual([
      real.discordId,
      "100000000000000002",
    ]);
  });

  it("keeps an id that only looks a bit like a ghost's", () => {
    expect(contactableIds(["Ghost:1", "1ghost:"])).toEqual(["Ghost:1", "1ghost:"]);
  });

  it("returns nothing for only ghosts", () => {
    expect(contactableIds([ghost.discordId])).toEqual([]);
  });
});

// The contract registers /ghosts only when ghostsAllowed(); `commands` is a
// static list today, so there's no seam to test yet.
it("registers /ghosts only on staging with GHOSTS_ENABLED=1", () => {
  // /site, /join and /raidlead are registered everywhere; only /ghosts depends on the switch.
  const names = (env: Record<string, string>) =>
    commandList(env)
      .map((c) => c.data.name)
      .filter((n) => !["site", "join", "raidlead", "roster", "attendance", "schedule", "timezone", "profile", "howitworks"].includes(n));
  expect(names({ GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" })).toEqual(["ghosts"]);
  expect(names({ GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "production" })).toEqual([]);
  expect(names({ RAILWAY_ENVIRONMENT_NAME: "staging" })).toEqual([]);
  expect(names({})).toEqual([]);
});
