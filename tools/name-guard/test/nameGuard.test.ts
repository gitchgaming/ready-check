// The owner's-name check (tools/name-guard) through real git: the hooks a
// cloud session installs, and the range check CI runs. The names here are
// made up; the real ones are only ever in a private setting.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const guard = resolve(import.meta.dirname, "../name-guard.mjs");
const hooks = resolve(import.meta.dirname, "../../../.githooks");
const NAMES = "Zephyrine, Quillbottom";

let repo: string;
let remote: string;

function env(names: string | null = NAMES, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const base: NodeJS.ProcessEnv = { ...process.env };
  delete base.BLOCKED_OWNER_NAMES;
  delete base.GITHUB_ACTIONS;
  Object.assign(base, extra);
  if (names !== null) base.BLOCKED_OWNER_NAMES = names;
  return base;
}

function git(args: string[], names?: string) {
  return spawnSync("git", args, { cwd: repo, env: env(names), encoding: "utf8" });
}

function ok(args: string[]) {
  const result = git(args);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function write(path: string, text: string) {
  mkdirSync(join(repo, path, ".."), { recursive: true });
  writeFileSync(join(repo, path), text);
}

function commit(message: string, names?: string) {
  ok(["add", "-A"]);
  return git(["commit", "-q", "-m", message], names);
}

// In Actions the check writes to stdout, where workflow commands such as
// ::error are read; `output` is both streams.
function range(base: string, head: string, extra: Record<string, string> = {}, names: string | null = NAMES) {
  const result = spawnSync("node", [guard, "range", base, head], {
    cwd: repo,
    env: env(names, { GITHUB_ACTIONS: "true", ...extra }),
    encoding: "utf8",
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "name-guard-"));
  repo = join(root, "work");
  remote = join(root, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  for (const [key, value] of [
    ["user.name", "Test"],
    ["user.email", "test@example.com"],
    ["commit.gpgsign", "false"],
    ["core.hooksPath", hooks],
  ]) ok(["config", key, value]);
  ok(["remote", "add", "origin", remote]);
  write("README.md", "hello\n");
  expect(commit("First").status).toBe(0);
  ok(["push", "-q", "origin", "main"]);
});

afterEach(() => {
  rmSync(join(repo, ".."), { recursive: true, force: true });
});

describe("the commit hooks", () => {
  it("let a clean commit through", () => {
    write("src/a.ts", "export const a = 1;\n");
    expect(commit("Add a").status).toBe(0);
  });

  it("refuse a name in an added line and say only where it is", () => {
    write("src/a.ts", "one\ntwo\n// thanks to zéphyrine\n");
    const result = commit("Add a");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("src/a.ts line 3");
    expect(result.stderr.toLowerCase()).not.toMatch(/zephyrine|zéphyrine|quillbottom/);
    expect(ok(["log", "--format=%s"])).toBe("First");
  });

  it("refuse a name in a file name", () => {
    write("docs/QUILLBOTTOM-notes.md", "notes\n");
    const result = commit("Add notes");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("(file name)");
  });

  it("refuse a name in the commit message", () => {
    write("src/a.ts", "a\n");
    const result = commit("Add a\n\nAs Quillbottom asked");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("commit message line 3");
  });

  it("refuse a name in the branch name", () => {
    ok(["checkout", "-q", "-b", "claude/zephyrine-fix"]);
    write("src/a.ts", "a\n");
    const result = commit("Add a");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("branch name");
  });

  it("ignore a name in a removed line", () => {
    write("src/a.ts", "zephyrine\n");
    expect(commit("Add a", "Someoneelse").status).toBe(0);
    write("src/a.ts", "the owner\n");
    expect(commit("Fix a").status).toBe(0);
  });

  it("let the owner's GitHub login through", () => {
    write("src/a.ts", "_Requested by @gitchgaming_\n");
    expect(commit("Credit @gitchgaming", "gitchgaming, Zephyrine").status).toBe(0);
  });

  it("refuse every commit, clearly, while the setting is missing", () => {
    write("src/a.ts", "a\n");
    const result = commit("Add a", "");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("BLOCKED_OWNER_NAMES isn't set");
  });

  it("refuse an entry too short to be a name", () => {
    write("src/a.ts", "a\n");
    const result = commit("Add a", "Zephyrine, Q");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("shorter than 3 letters");
  });
});

describe("the push hook", () => {
  it("refuses a commit that skipped the commit hooks", () => {
    ok(["checkout", "-q", "-b", "feature"]);
    write("src/a.ts", "Zephyrine\n");
    ok(["add", "-A"]);
    ok(["commit", "-q", "--no-verify", "-m", "Sneak"]);
    const sha = ok(["rev-parse", "--short=7", "HEAD"]);
    const result = git(["push", "-q", "origin", "feature"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`commit ${sha}: src/a.ts line 1`);
    expect(git(["ls-remote", "origin", "feature"]).stdout).toBe("");
  });

  it("refuses a branch name on the remote", () => {
    write("src/a.ts", "a\n");
    expect(commit("Add a").status).toBe(0);
    const result = git(["push", "-q", "origin", "HEAD:refs/heads/quillbottom"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("branch name");
  });

  it("lets a clean push through", () => {
    ok(["checkout", "-q", "-b", "feature"]);
    write("src/a.ts", "a\n");
    expect(commit("Add a").status).toBe(0);
    expect(git(["push", "-q", "origin", "feature"]).status).toBe(0);
  });
});

describe("the pull request check", () => {
  let base: string;
  beforeEach(() => {
    base = ok(["rev-parse", "HEAD"]);
    ok(["checkout", "-q", "-b", "feature"]);
  });

  function sneak(path: string, text: string, message: string) {
    write(path, text);
    ok(["add", "-A"]);
    ok(["commit", "-q", "--no-verify", "-m", message]);
    return ok(["rev-parse", "HEAD"]);
  }

  it("passes a clean pull request", () => {
    const head = sneak("src/a.ts", "a\n", "Add a");
    const result = range(base, head, { PR_TITLE: "Add a", PR_BODY: "_Requested by @gitchgaming_", PR_BRANCH: "feature" });
    expect(result.status, result.output).toBe(0);
  });

  it("finds a name in any commit, even one a later commit took out", () => {
    const first = sneak("src/a.ts", "x\nQuillbottom\n", "Add a");
    const head = sneak("src/a.ts", "x\nthe owner\n", "Fix a");
    const result = range(base, head);
    expect(result.status).toBe(1);
    expect(result.output).toContain(`::error title=Owner's name::found in commit ${first.slice(0, 7)}: src/a.ts line 2`);
  });

  it("finds a name in the title, description and branch, and never prints it", () => {
    const head = sneak("src/a.ts", "a\n", "Add a");
    const result = range(base, head, {
      PR_TITLE: "Fix for Zephyrine",
      PR_BODY: "line one\n\nThanks QUILLBOTTOM",
      PR_BRANCH: "claude/zephyrine",
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("PR title");
    expect(result.output).toContain("PR description line 3");
    expect(result.output).toContain("branch name");
    expect(result.output.toLowerCase()).not.toMatch(/zephyrine|quillbottom/);
  });

  it("checks a merge's message but not what it merged in from the base", () => {
    ok(["checkout", "-q", "main"]);
    write("main.txt", "main\n");
    expect(commit("On main").status).toBe(0);
    const newBase = ok(["rev-parse", "HEAD"]);
    ok(["checkout", "-q", "feature"]);
    sneak("src/a.ts", "a\n", "Add a");
    ok(["merge", "-q", "--no-verify", "--no-edit", "main"]);
    const head = ok(["rev-parse", "HEAD"]);
    expect(range(newBase, head).status).toBe(0);
  });

  // QA: ways a made-up name still got through (2026-12-28).
  // BUG: the commit's author and committer (name and email) are public on GitHub but never checked.
  it.fails("finds a name in a commit's author or committer", () => {
    write("src/a.ts", "a\n");
    ok(["add", "-A"]);
    ok(["-c", "user.name=Zephyrine Q", "commit", "-q", "--no-verify", "-m", "Add a"]);
    const head = ok(["rev-parse", "HEAD"]);
    expect(range(base, head).status).toBe(1);
    write("src/b.ts", "b\n");
    ok(["add", "-A"]);
    ok(["-c", "user.email=quillbottom@example.com", "commit", "-q", "--no-verify", "-m", "Add b"]);
    expect(range(head, ok(["rev-parse", "HEAD"])).status).toBe(1);
  });

  // BUG: a merge's own changes (a conflict resolution, or anything added while it was open) aren't checked.
  it.fails("finds a name a merge commit adds itself", () => {
    ok(["checkout", "-q", "main"]);
    write("main.txt", "main\n");
    expect(commit("On main").status).toBe(0);
    const newBase = ok(["rev-parse", "HEAD"]);
    ok(["checkout", "-q", "feature"]);
    sneak("src/a.ts", "a\n", "Add a");
    ok(["merge", "-q", "--no-verify", "--no-commit", "main"]);
    write("src/evil.ts", "// Quillbottom\n");
    ok(["add", "-A"]);
    ok(["commit", "-q", "--no-verify", "-m", "Merge main"]);
    expect(range(newBase, ok(["rev-parse", "HEAD"])).status).toBe(1);
  });

  // BUG: git treats a file with a NUL byte as binary, and the -U0 diff shows no lines for it.
  it.fails("finds a name in a file git treats as binary", () => {
    const head = sneak("fixtures/blob.dat", "hello Zephyrine\u0000tail", "Add fixture");
    expect(range(base, head).status).toBe(1);
  });

  it("finds a name in a renamed file's new name, and in mixed case with accents in a multi-line message", () => {
    const first = sneak("docs/notes.md", "n\n", "Add notes");
    ok(["mv", "docs/notes.md", "docs/ZÉPHYRINE.md"]);
    ok(["commit", "-q", "--no-verify", "-m", "Rename\n\nline two\nthanks qUiLlBoTtOm"]);
    const result = range(first, ok(["rev-parse", "HEAD"]));
    expect(result.status).toBe(1);
    expect(result.output).toContain("(file name)");
    expect(result.output).toMatch(/message line 4/);
  });

  it("re-checks on an edited PR title (the workflow runs on edited)", async () => {
    const { readFileSync } = await import("node:fs");
    const workflow = readFileSync(resolve(import.meta.dirname, "../../../.github/workflows/name-guard.yml"), "utf8");
    expect(workflow).toMatch(/types: \[[^\]]*edited/);
  });

  it("fails clearly when the secret is missing", () => {
    const head = sneak("src/a.ts", "a\n", "Add a");
    const result = range(base, head, {}, null);
    expect(result.status).toBe(2);
    expect(result.output).toContain("BLOCKED_OWNER_NAMES repository secret");
  });
});
