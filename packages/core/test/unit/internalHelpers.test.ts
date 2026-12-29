import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

// Core helpers that skip the access check, because their callers have just
// made it (E3 security review): only the intended files may use them.

const ROOT = join(import.meta.dirname, "../../../..");
const SOURCES = ["packages/core/src", "apps/bot/src", "apps/web/src", "apps/web/client/src"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "generated" || name === "node_modules") return [];
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

const users = (name: string) =>
  SOURCES.flatMap((dir) => files(join(ROOT, dir)))
    .filter((path) => new RegExp(`\\b${name}\\b`).test(readFileSync(path, "utf8")))
    .map((path) => relative(ROOT, path))
    .sort();

it("uses createCharacterInTx only in characters.ts and joins.ts", () => {
  expect(users("createCharacterInTx")).toEqual(["packages/core/src/characters.ts", "packages/core/src/joins.ts"]);
});

it("uses placeGhostInTx only in teams.ts and ghosts.ts", () => {
  expect(users("placeGhostInTx")).toEqual(["packages/core/src/ghosts.ts", "packages/core/src/teams.ts"]);
});

// guilds.ts: createOneTeamInTx, the guild's one team made in another change's transaction (the plan's switches).
it("uses writeAudit only in audit.ts, characters.ts and guilds.ts", () => {
  expect(users("writeAudit")).toEqual(["packages/core/src/audit.ts", "packages/core/src/characters.ts", "packages/core/src/guilds.ts"]);
});

it("uses placeInTx only in teams.ts, joins.ts (E4's approve) and seed.ts (E5)", () => {
  expect(users("placeInTx")).toEqual(["packages/core/src/joins.ts", "packages/core/src/seed.ts", "packages/core/src/teams.ts"]);
});

// E5: the seed step writes past dates. It checks for itself at runtime, and
// only seed.ts may call it at all.
it("uses seedMemberInTx only in seed.ts", () => {
  expect(users("seedMemberInTx")).toEqual(["packages/core/src/seed.ts"]);
});

// E4: the post's reads and bookkeeping skip the action table (system job
// join.notify), so only the bot's post module may call them, never a site route.
it.each(["requestForPost", "recordRequestPost", "forgetRequestPost", "outcomeDelivered", "waitingOutcomes", "requestsToRedraw", "postedRequestsOf"])(
  "uses %s only in joins.ts and the bot's joinPosts.ts",
  (name) => {
    expect(users(name)).toEqual(["apps/bot/src/lib/joinPosts.ts", "packages/core/src/joins.ts"]);
  },
);

it("names no system job as an action too (E4 security review)", async () => {
  const { ACTION_RULES, SYSTEM_JOBS } = await import("@ready-check/core/accessControl.js");
  expect(SYSTEM_JOBS.filter((job) => Object.hasOwn(ACTION_RULES, job))).toEqual([]);
});
