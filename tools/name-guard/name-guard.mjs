#!/usr/bin/env node
// Refuses the owner's name anywhere it could reach GitHub: staged changes,
// file names, commit messages, the branch name, and on a pull request its
// title and description. The names are never in the repository: they come
// from the BLOCKED_OWNER_NAMES setting (a Claude environment variable in
// cloud sessions, a repository secret in GitHub Actions), separated by
// commas or new lines. A match reports only where it is (a file and line,
// "commit message", "branch name"), never the name or the line, so nothing
// here can print it. Plain Node with no dependencies, so the git hooks work
// before `npm install`.
//
//   name-guard.mjs staged          the index and the current branch (pre-commit)
//   name-guard.mjs message <file>  a commit message file (commit-msg)
//   name-guard.mjs push            what git is about to push, from stdin (pre-push)
//   name-guard.mjs range <base> <head>
//                                  every commit in base..head, plus PR_TITLE,
//                                  PR_BODY and PR_BRANCH from the environment (CI)
//
// Exit codes: 0 clean, 1 a match, 2 the setting is missing or unusable.

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SETTING = "BLOCKED_OWNER_NAMES";
// Text that may appear even if an entry is part of it: the owner's GitHub
// login, which the PR attribution line credits.
const ALLOWED = ["gitchgaming"];
const ZERO_SHA = /^0+$/;

/** Lower case, no accents, no invisible characters, compatibility forms folded. */
export function fold(text) {
  return text.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").toLowerCase();
}

export function readNames(env = process.env) {
  const raw = env[SETTING];
  if (raw === undefined || raw.trim() === "") return { error: "missing" };
  const names = raw
    .split(/[,;\n\r]+/)
    .map((entry) => fold(entry.trim()))
    .filter((entry) => entry !== "");
  if (names.length === 0) return { error: "missing" };
  if (names.some((name) => name.length < 3)) return { error: "short" };
  return { names };
}

/** The 1-based line numbers of `text` that hold one of `names`. */
export function matchingLines(text, names) {
  const allowed = ALLOWED.map(fold);
  const lines = [];
  text.split("\n").forEach((line, index) => {
    let folded = fold(line);
    for (const ok of allowed) folded = folded.split(ok).join(" ");
    if (names.some((name) => folded.includes(name))) lines.push(index + 1);
  });
  return lines;
}

function git(args, input) {
  return execFileSync("git", ["-c", "core.quotepath=off", ...args], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    input,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

/** Undoes git's C-style quoting of an unusual path ("a\tb", octal UTF-8). */
function unquotePath(path) {
  if (!path.startsWith('"')) return path;
  const bytes = [];
  const body = path.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char !== "\\") {
      bytes.push(...Buffer.from(char, "utf8"));
      continue;
    }
    const next = body[++i];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(body.slice(i, i + 3), 8));
      i += 2;
    } else {
      bytes.push({ n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 }[next] ?? next.charCodeAt(0));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

/**
 * The places in a unified diff (made with -U0) where an added line or a new
 * file name holds a name: "path line N" or "path (file name)".
 */
export function findingsInDiff(diff, names, prefix = "") {
  const findings = [];
  let path = null;
  let line = 0;
  // Between "diff --git" and a file's first hunk, lines are headers; after
  // it, a line starting "+++" is an added line that starts "++".
  let header = false;
  for (const text of diff.split("\n")) {
    if (text.startsWith("diff --git ")) {
      path = null;
      header = true;
      continue;
    }
    if (header && text.startsWith("+++ ")) {
      const target = text.slice(4);
      path = target === "/dev/null" ? null : unquotePath(target).replace(/^b\//, "");
      if (path !== null && matchingLines(path, names).length > 0) findings.push(`${prefix}${path} (file name)`);
      continue;
    }
    if (header && (text.startsWith("rename to ") || text.startsWith("copy to "))) {
      const target = unquotePath(text.replace(/^(rename|copy) to /, ""));
      if (matchingLines(target, names).length > 0) findings.push(`${prefix}${target} (file name)`);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      header = false;
      line = Number(hunk[1]);
      continue;
    }
    if (header || path === null) continue;
    if (text.startsWith("+")) {
      if (matchingLines(text.slice(1), names).length > 0) findings.push(`${prefix}${path} line ${line}`);
      line++;
    }
  }
  return findings;
}

function inText(text, names, where) {
  return matchingLines(text, names).map((n) => `${where} line ${n}`);
}

function inBranch(branch, names) {
  return branch && matchingLines(branch, names).length > 0 ? ["branch name"] : [];
}

function currentBranch() {
  try {
    return git(["symbolic-ref", "--quiet", "--short", "HEAD"]).trim();
  } catch {
    return ""; // detached HEAD
  }
}

const DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "-U0", "--find-renames"];

function commitFindings(sha, names) {
  const short = sha.slice(0, 7);
  const findings = inText(git(["log", "-1", "--format=%B", sha]), names, `commit ${short} message`);
  const parents = git(["rev-list", "--parents", "-n", "1", sha]).trim().split(" ").length - 1;
  // A merge brings in commits that are either checked on their own or already
  // on the base branch, so only its message is its own.
  if (parents <= 1) {
    const diff = git(["show", "--format=", ...DIFF, sha]);
    findings.push(...findingsInDiff(diff, names, `commit ${short}: `));
  }
  return findings;
}

function rangeFindings(revListArgs, names) {
  const shas = git(["rev-list", "--reverse", ...revListArgs]).split("\n").filter(Boolean);
  return shas.flatMap((sha) => commitFindings(sha, names));
}

export function run(argv, env = process.env, stdin = "") {
  const [mode, ...args] = argv;
  const loaded = readNames(env);
  if (loaded.error) {
    const where = env.GITHUB_ACTIONS === "true"
      ? `the ${SETTING} repository secret (Settings → Secrets and variables → Actions)`
      : `${SETTING} in the Claude environment's variables, then start a new session`;
    const problem = loaded.error === "missing"
      ? `${SETTING} isn't set, so the check for the owner's name can't run.`
      : `An entry in ${SETTING} is shorter than 3 letters, which would match too much.`;
    return { code: 2, out: [`Owner's name check: ${problem}`, `Add or fix ${where}. See docs/releasing.md → The owner's name.`] };
  }
  const { names } = loaded;
  let findings;
  switch (mode) {
    case "staged":
      findings = [
        ...findingsInDiff(git(["diff", "--cached", ...DIFF]), names),
        ...inBranch(currentBranch(), names),
      ];
      break;
    case "message":
      findings = inText(readFileSync(args[0], "utf8"), names, "commit message");
      break;
    case "push":
      findings = [];
      for (const entry of stdin.split("\n").filter(Boolean)) {
        const [, localSha, remoteRef, remoteSha] = entry.split(" ");
        if (ZERO_SHA.test(localSha)) continue; // a delete pushes nothing
        findings.push(...inBranch(remoteRef.replace(/^refs\/(heads|tags)\//, ""), names));
        const range = ZERO_SHA.test(remoteSha) ? [localSha, "--not", "--remotes"] : [`${remoteSha}..${localSha}`];
        findings.push(...rangeFindings(range, names));
      }
      break;
    case "range":
      findings = [
        ...rangeFindings([`${args[0]}..${args[1]}`], names),
        ...inBranch(env.PR_BRANCH ?? "", names),
        ...(matchingLines(env.PR_TITLE ?? "", names).length > 0 ? ["PR title"] : []),
        ...inText(env.PR_BODY ?? "", names, "PR description"),
      ];
      break;
    default:
      return { code: 2, out: [`Owner's name check: unknown mode "${mode ?? ""}".`] };
  }
  findings = [...new Set(findings)];
  if (findings.length === 0) return { code: 0, out: [] };
  const out = ["Owner's name check: the owner's name was found here. Take it out (write \"the owner\") and try again:"];
  for (const finding of findings) {
    out.push(env.GITHUB_ACTIONS === "true" ? `::error title=Owner's name::found in ${finding}` : `  ${finding}`);
  }
  return { code: 1, out };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const needsStdin = process.argv[2] === "push";
  const stdin = needsStdin ? readFileSync(0, "utf8") : "";
  const result = run(process.argv.slice(2), process.env, stdin);
  // Workflow commands (::error) are read from stdout.
  const write = process.env.GITHUB_ACTIONS === "true" ? console.log : console.error;
  for (const line of result.out) write(line);
  process.exit(result.code);
}
