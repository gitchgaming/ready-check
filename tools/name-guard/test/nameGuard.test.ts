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

  it("allow the login only as a whole word, so a name written around it is caught", () => {
    write("src/a.ts", "Zgitchgamingine\n");
    const result = commit("Add a", "zgitchgamingine");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("src/a.ts line 1");
    write("src/a.ts", "(@gitchgaming), gitchgaming/ready-check\n");
    expect(commit("Add a", "zgitchgamingine, gitchgaming").status).toBe(0);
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

  // QA: ways a made-up name got through (2026-12-28), now caught.
  it("finds a name in a commit's author or committer", () => {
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

  it("finds a name a merge commit adds itself", () => {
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

  it("finds a name in a file git treats as binary", () => {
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

  it("gives the secret only to PRs from this repository, and fails a fork's instead of skipping it", async () => {
    const { readFileSync } = await import("node:fs");
    const workflow = readFileSync(resolve(import.meta.dirname, "../../../.github/workflows/name-guard.yml"), "utf8");
    const steps = workflow.split(/\n      - /).slice(1);
    const sameRepo = "if: github.event.pull_request.head.repo.full_name == github.repository";
    const secretSteps = steps.filter((step) => step.includes("secrets."));
    expect(secretSteps).toHaveLength(1);
    expect(secretSteps[0]).toContain(sameRepo);
    const fork = steps.find((step) => step.includes("head.repo.full_name != github.repository"));
    expect(fork).toContain("exit 1");
    expect(fork).not.toContain("secrets.");
    expect(workflow).not.toMatch(/^    if:/m); // no job-level condition that could skip it
    // The checker that sees the secret is the base branch's, never the PR's.
    const run = secretSteps[0].split("\n").find((line) => line.includes("run:")) ?? "";
    expect(run).toContain('node "$RUNNER_TEMP/name-guard.mjs"');
    expect(workflow).toContain('git show "$BASE_SHA:tools/name-guard/name-guard.mjs" > "$RUNNER_TEMP/name-guard.mjs"');
  });

  it("fails clearly when the secret is missing", () => {
    const head = sneak("src/a.ts", "a\n", "Add a");
    const result = range(base, head, {}, null);
    expect(result.status).toBe(2);
    expect(result.output).toContain("BLOCKED_OWNER_NAMES repository secret");
  });
});

describe("what the check prints", () => {
  const forbidden = /zephyrine|zéphyrine|quillbottom/i;

  it("never holds a configured name, in any mode", () => {
    // A name in a folder, a file name, a branch, the author, a merge and the PR text.
    const base = ok(["rev-parse", "HEAD"]);
    ok(["checkout", "-q", "-b", "claude/quillbottom-fix"]);
    write("Zephyrine/QUILLBOTTOM.md", "zéphyrine\n");
    ok(["add", "-A"]);
    const staged = spawnSync("node", [guard, "staged"], { cwd: repo, env: env(), encoding: "utf8" });
    expect(staged.status).toBe(1);
    expect(staged.stderr).toContain("‹name›/‹name›.md (file name)");
    ok(["-c", "user.name=Zephyrine", "commit", "-q", "--no-verify", "-m", "For Zephyrine"]);
    const head = ok(["rev-parse", "HEAD"]);
    const message = join(repo, "..", "MSG");
    writeFileSync(message, "Thanks Quillbottom\n");
    const outputs = [
      staged.stdout + staged.stderr,
      spawnSync("node", [guard, "message", message], { cwd: repo, env: env(), encoding: "utf8" }).stderr,
      spawnSync("node", [guard, "text"], { cwd: repo, env: env(), input: "hi Zephyrine", encoding: "utf8" }).stderr,
      git(["push", "origin", "HEAD"]).stderr,
      range(base, head, { PR_TITLE: "Zephyrine", PR_BODY: "Quillbottom", PR_BRANCH: "claude/quillbottom-fix" }).output,
      range("no-such-commit", head).output,
    ];
    for (const output of outputs) {
      expect(output).toContain("Owner's name check");
      expect(output).not.toMatch(forbidden);
    }
  });

  it("refuses a commit by an author whose name or email holds a name", () => {
    write("src/a.ts", "a\n");
    ok(["add", "-A"]);
    const result = spawnSync("git", ["-c", "user.email=quillbottom@example.com", "commit", "-q", "-m", "Add a"], {
      cwd: repo,
      env: env(),
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("commit author (name or email)");
    expect(result.stderr).toContain("git config user.name and user.email");
  });

  it("escapes a GitHub annotation so a path can't end it or start another command", () => {
    const base = ok(["rev-parse", "HEAD"]);
    write("src/100%\n::warning::x.ts", "Zephyrine\n");
    ok(["add", "-A"]);
    ok(["commit", "-q", "--no-verify", "-m", "Odd file"]);
    const result = range(base, ok(["rev-parse", "HEAD"]));
    expect(result.status).toBe(1);
    const annotations = result.output.split("\n").filter((line) => line.startsWith("::"));
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toContain("100%25%0A::warning::x.ts line 1");
  });

  it("says plainly when the remote branch has moved on", () => {
    ok(["checkout", "-q", "-b", "feature"]);
    write("src/a.ts", "a\n");
    expect(commit("Add a").status).toBe(0);
    ok(["push", "-q", "origin", "feature"]);
    // Someone else pushes to the branch from another clone.
    const other = join(repo, "..", "other");
    execFileSync("git", ["clone", "-q", "-b", "feature", remote, other]);
    writeFileSync(join(other, "b.txt"), "b\n");
    execFileSync("git", ["-C", other, "add", "-A"]);
    execFileSync("git", ["-C", other, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "Theirs"]);
    execFileSync("git", ["-C", other, "-c", "core.hooksPath=/dev/null", "push", "-q", "origin", "feature"]);
    write("src/c.ts", "c\n");
    expect(commit("Add c").status).toBe(0);
    const result = spawnSync("node", [guard, "push"], {
      cwd: repo,
      env: env(),
      input: `refs/heads/feature ${ok(["rev-parse", "HEAD"])} refs/heads/feature ${execFileSync("git", ["-C", other, "rev-parse", "HEAD"], { encoding: "utf8" }).trim()}\n`,
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("has commits this clone doesn't have");
    expect(result.stderr).toContain("git fetch origin feature && git merge FETCH_HEAD");
    expect(result.stderr).not.toMatch(/at .*\.mjs:\d+/);
  });

  it("checks text for Claude's GitHub tool hook", () => {
    const hook = resolve(import.meta.dirname, "../../../.claude/hooks/pr-attribution-guard.sh");
    const send = (text: string) =>
      spawnSync("bash", [hook], { env: env(), input: JSON.stringify({ tool_input: { body: text } }), encoding: "utf8" });
    expect(send("_Requested by @gitchgaming_").status).toBe(0);
    const refused = send("Thanks, Zephyrine");
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("text line 1");
    expect(refused.stderr).not.toMatch(forbidden);
  });
});
