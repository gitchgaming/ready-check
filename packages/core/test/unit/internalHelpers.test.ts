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

it("uses writeAudit only in audit.ts and characters.ts", () => {
  expect(users("writeAudit")).toEqual(["packages/core/src/audit.ts", "packages/core/src/characters.ts"]);
});
