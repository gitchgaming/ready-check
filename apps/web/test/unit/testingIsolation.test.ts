import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// D7: the fake sign-in, the fake Discord and its hook, the seed and the
// raised rate limits live only in apps/web/src/testing, which no build
// includes. Nothing that ships may import from there or raise the limits.
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const shipped = ["packages/core/src", "apps/bot/src", "apps/web/src", "apps/web/client/src"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "testing" || name === "generated" ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const sources = shipped.flatMap((dir) => files(join(root, dir))).map((path) => ({ path: relative(root, path), text: readFileSync(path, "utf8") }));

it("finds the shipped sources", () => {
  expect(sources.length).toBeGreaterThan(50);
});

it("never imports from apps/web/src/testing", () => {
  const offenders = sources.filter((s) => /from\s+["'][^"']*\/testing\//.test(s.text) || /import\(["'][^"']*\/testing\//.test(s.text));
  expect(offenders.map((s) => s.path)).toEqual([]);
});

it("never names the test routes", () => {
  const offenders = sources.filter((s) => s.text.includes("/test/discord") || s.text.includes("/auth/test-signin"));
  expect(offenders.map((s) => s.path)).toEqual([]);
});

it("never raises the rate limits (only the testing entry passes `limits`)", () => {
  const offenders = sources.filter((s) => /\blimits:\s*\{\s*(api|signIn|callbacks|streamOpens):/.test(s.text));
  expect(offenders.map((s) => s.path)).toEqual([]);
});
