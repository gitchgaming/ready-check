#!/usr/bin/env node
// Refuses the owner's name anywhere it could reach GitHub: staged changes,
// file names, commit messages, commit authors and committers, the branch
// name, and on a pull request its title and description. The names are never
// in the repository: they come from the BLOCKED_OWNER_NAMES setting (a Claude
// environment variable in cloud sessions, a repository secret in GitHub
// Actions), separated by commas or new lines. A match reports only where it
// is, and every line this prints is masked first (mask), so a name in a file
// path or a git error shows as ‹name›. Plain Node with no dependencies, so
// the git hooks work before `npm install`.
//
//   name-guard.mjs staged          the index, the branch and who'd author it (pre-commit)
//   name-guard.mjs message <file>  a commit message file (commit-msg)
//   name-guard.mjs push            what git is about to push, from stdin (pre-push)
//   name-guard.mjs range <base> <head>
//                                  every commit in base..head, plus PR_TITLE,
//                                  PR_BODY and PR_BRANCH from the environment (CI)
//   name-guard.mjs text            any text, from stdin (Claude's GitHub tool hook)
//
// Exit codes: 0 clean, 1 a match, 2 the setting is missing or unusable, or
// git failed.

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SETTING = "BLOCKED_OWNER_NAMES";
// Text that may appear even if an entry is part of it: the owner's GitHub
// login, which the PR attribution line credits.
const ALLOWED = ["gitchgaming"];
const ALLOWED_WORDS = ALLOWED.map(
  (word) => new RegExp(`(?<![\\p{L}\\p{N}])${fold(word)}(?![\\p{L}\\p{N}])`, "gu"),
);
const ZERO_SHA = /^0+$/;
const MASK = "‹name›";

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

/** Whether a line holds one of `names`, once the allowed login is set aside. */
function holds(line, names) {
  let folded = fold(line);
  // Only as a whole word, so a name written around it is still caught.
  for (const ok of ALLOWED_WORDS) folded = folded.replace(ok, " ");
  return names.some((name) => folded.includes(name));
}

/** The 1-based line numbers of `text` that hold one of `names`. */
export function matchingLines(text, names) {
  const lines = [];
  text.split("\n").forEach((line, index) => {
    if (holds(line, names)) lines.push(index + 1);
  });
  return lines;
}

/**
 * `text` with every stretch that folds to one of `names` replaced by ‹name›:
 * the last step before anything is printed.
 */
export function mask(text, names) {
  if (names.length === 0) return text;
  const chars = [...text];
  // Fold one character at a time, remembering which character each folded
  // one came from, so a match maps back to the original text.
  let folded = "";
  const from = [];
  chars.forEach((char, index) => {
    const f = fold(char);
    folded += f;
    for (let i = 0; i < f.length; i++) from.push(index);
  });
  const hidden = new Array(chars.length).fill(false);
  for (const name of names) {
    for (let at = folded.indexOf(name); at !== -1; at = folded.indexOf(name, at + 1)) {
      for (let i = at; i < at + name.length; i++) hidden[from[i]] = true;
    }
  }
  let out = "";
  chars.forEach((char, index) => {
    if (!hidden[index]) out += char;
    else if (index === 0 || !hidden[index - 1]) out += MASK;
  });
  return out;
}

class GitFailed extends Error {}

function git(args, input) {
  try {
    return execFileSync("git", ["-c", "core.quotepath=off", ...args], {
      encoding: "utf8",
      maxBuffer: 512 * 1024 * 1024,
      input,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    throw new GitFailed(String(error?.stderr ?? "").trim() || `git ${args[0]} failed`);
  }
}

function hasCommit(sha) {
  try {
    git(["cat-file", "-e", `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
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

// A finding is { kind, where }: kind picks the advice printed with it (FIXES),
// where is the place, which mask() cleans before it's printed.

/**
 * The places in a unified diff (made with -U0) where an added line or a new
 * file name holds a name.
 */
export function findingsInDiff(diff, names, prefix = "", kinds = { line: "line", file: "file name" }) {
  const findings = [];
  let path = null;
  let line = 0;
  // Between "diff --git" and a file's first hunk, lines are headers; after
  // it, a line starting "+++" is an added line that starts "++".
  let header = false;
  const fileName = (target) => {
    if (holds(target, names)) findings.push({ kind: kinds.file, where: `${prefix}${target} (file name)` });
  };
  for (const text of diff.split("\n")) {
    if (text.startsWith("diff --git ") || text.startsWith("diff --cc ") || text.startsWith("diff --combined ")) {
      path = null;
      header = true;
      continue;
    }
    if (header && text.startsWith("+++ ")) {
      const target = text.slice(4);
      path = target === "/dev/null" ? null : unquotePath(target).replace(/^b\//, "");
      if (path !== null) fileName(path);
      continue;
    }
    if (header && (text.startsWith("rename to ") || text.startsWith("copy to "))) {
      fileName(unquotePath(text.replace(/^(rename|copy) to /, "")));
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
      if (holds(text.slice(1), names)) findings.push({ kind: kinds.line, where: `${prefix}${path} line ${line}` });
      line++;
    }
  }
  return findings;
}

function inText(text, names, kind, where) {
  return matchingLines(text, names).map((n) => ({ kind, where: `${where} line ${n}` }));
}

function inBranch(branch, names) {
  return branch && holds(branch, names) ? [{ kind: "branch", where: "branch name" }] : [];
}

function currentBranch() {
  try {
    return git(["symbolic-ref", "--quiet", "--short", "HEAD"]).trim();
  } catch {
    return ""; // detached HEAD
  }
}

/** Who the next commit would be by: git's own idea, with any GIT_AUTHOR_* set. */
function identityFindings(names) {
  const findings = [];
  for (const [variable, role] of [["GIT_AUTHOR_IDENT", "author"], ["GIT_COMMITTER_IDENT", "committer"]]) {
    let ident = "";
    try {
      ident = git(["var", variable]).replace(/ \d+ [+-]\d{4}\s*$/, "");
    } catch {
      continue; // no identity yet: git refuses the commit itself
    }
    if (holds(ident, names)) findings.push({ kind: "identity", where: `commit ${role} (name or email)` });
  }
  return findings;
}

// --text: a file git calls binary (a NUL byte) still shows its lines.
const DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "--text", "-U0", "--find-renames"];

function commitFindings(sha, names) {
  const short = sha.slice(0, 7);
  const [author, committer, ...message] = git(["log", "-1", "--format=%an <%ae>%x00%cn <%ce>%x00%B", sha]).split("\0");
  const findings = [];
  if (holds(author, names)) findings.push({ kind: "commit-identity", where: `commit ${short} author (name or email)` });
  if (holds(committer, names)) findings.push({ kind: "commit-identity", where: `commit ${short} committer (name or email)` });
  findings.push(...inText(message.join("\0"), names, "commit-message", `commit ${short} message`));
  const parents = git(["rev-list", "--parents", "-n", "1", sha]).trim().split(" ").length - 1;
  const kinds = { line: "commit-line", file: "commit-file" };
  if (parents <= 1) {
    findings.push(...findingsInDiff(git(["show", "--format=", ...DIFF, sha]), names, `commit ${short}: `, kinds));
  } else {
    // A merge's own changes: what it holds beyond what git would have merged
    // by itself (conflict fixes, anything added while it was open). What it
    // merged in is checked as its own commits, or is already on the base.
    findings.push(...findingsInDiff(git(["show", "--format=", "--remerge-diff", ...DIFF, sha]), names, `merge ${short}: `, kinds));
  }
  return findings;
}

function rangeFindings(revListArgs, names) {
  const shas = git(["rev-list", "--reverse", ...revListArgs]).split("\n").filter(Boolean);
  return shas.flatMap((sha) => commitFindings(sha, names));
}

// What to do about each kind of place. Commits already made need their
// history rewritten before they're pushed; once pushed, GitHub keeps them.
const FIXES = {
  line: "In a file: edit the line, then stage it again.",
  "file name": "In a file name: rename it (git mv), then commit.",
  branch: "In the branch name: rename the branch (git branch -m <new name>).",
  identity: "In who you commit as: fix git config user.name and user.email.",
  message: "In the commit message: write it again without the name.",
  "commit-message": "In a commit that's already made: for the last one, git commit --amend; for older ones, git reset --soft <the last clean commit> and commit again. Never --no-verify.",
  "commit-line": "In a commit that's already made: fix the file, then git commit --amend (the last commit) or git reset --soft <the last clean commit> and commit again.",
  "commit-file": "In a commit that's already made: git mv the file, then amend or git reset --soft <the last clean commit> and commit again.",
  "commit-identity": "In a commit's author or committer: fix git config user.name and user.email, then git commit --amend --reset-author --no-edit (or reset --soft and commit again).",
  "pr-title": "In the PR title: edit it on GitHub; the check runs again.",
  "pr-body": "In the PR description: edit it on GitHub; the check runs again.",
  text: "In the text being sent to GitHub: take the name out and send it again.",
};
const PUSHED = "If those commits are already in a PR, GitHub keeps them even after a fix: push clean commits to a new branch, open a new PR and close the old one.";

/** A GitHub workflow command's message, escaped so it can't end the command or start another. */
export function escapeAnnotation(text) {
  return text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function settingProblem(error, env) {
  const where = env.GITHUB_ACTIONS === "true"
    ? `the ${SETTING} repository secret (Settings → Secrets and variables → Actions)`
    : `${SETTING} in the Claude environment's variables, then start a new session`;
  const problem = error === "missing"
    ? `${SETTING} isn't set, so the check for the owner's name can't run.`
    : `An entry in ${SETTING} is shorter than 3 letters, which would match too much.`;
  return [`Owner's name check: ${problem}`, `Add or fix ${where}. See docs/releasing.md → The owner's name.`];
}

function check(mode, args, env, stdin, names) {
  switch (mode) {
    case "staged":
      return [
        ...findingsInDiff(git(["diff", "--cached", ...DIFF]), names),
        ...inBranch(currentBranch(), names),
        ...identityFindings(names),
      ];
    case "message":
      return inText(readFileSync(args[0], "utf8"), names, "message", "commit message");
    case "push": {
      const findings = [];
      for (const entry of stdin.split("\n").filter(Boolean)) {
        const [, localSha, remoteRef, remoteSha] = entry.split(" ");
        if (ZERO_SHA.test(localSha)) continue; // a delete pushes nothing
        const branch = remoteRef.replace(/^refs\/(heads|tags)\//, "");
        findings.push(...inBranch(branch, names));
        if (!ZERO_SHA.test(remoteSha) && !hasCommit(remoteSha)) {
          return {
            failed: [
              `Owner's name check: ${branch} on the remote has commits this clone doesn't have, so the check can't tell what this push adds.`,
              `Fetch and merge them first (git fetch origin ${branch} && git merge FETCH_HEAD), then push again.`,
            ],
          };
        }
        const range = ZERO_SHA.test(remoteSha) ? [localSha, "--not", "--remotes"] : [`${remoteSha}..${localSha}`];
        findings.push(...rangeFindings(range, names));
      }
      return findings;
    }
    case "range":
      return [
        ...rangeFindings([`${args[0]}..${args[1]}`], names),
        ...inBranch(env.PR_BRANCH ?? "", names),
        ...(holds(env.PR_TITLE ?? "", names) ? [{ kind: "pr-title", where: "PR title" }] : []),
        ...inText(env.PR_BODY ?? "", names, "pr-body", "PR description"),
      ];
    case "text":
      return inText(stdin, names, "text", "text");
    default:
      return { failed: [`Owner's name check: unknown mode "${mode ?? ""}".`] };
  }
}

export function run(argv, env = process.env, stdin = "") {
  const [mode, ...args] = argv;
  const loaded = readNames(env);
  if (loaded.error) return { code: 2, out: settingProblem(loaded.error, env) };
  const { names } = loaded;
  const actions = env.GITHUB_ACTIONS === "true";
  let result;
  try {
    result = check(mode, args, env, stdin, names);
  } catch (error) {
    if (!(error instanceof GitFailed)) throw error;
    result = { failed: ["Owner's name check: git failed, so nothing was checked:", ...error.message.split("\n").map((l) => `  ${l}`)] };
  }
  if (!Array.isArray(result)) return { code: 2, out: result.failed.map((line) => mask(line, names)) };
  const seen = new Set();
  const findings = result.filter((f) => !seen.has(f.where) && seen.add(f.where));
  if (findings.length === 0) return { code: 0, out: [] };
  const out = ["Owner's name check: the owner's name is in these places (shown as ‹name› where it's part of one):"];
  for (const { where } of findings) {
    const place = mask(where, names);
    out.push(actions ? `::error title=Owner's name::${escapeAnnotation(`found in ${place}`)}` : `  ${place}`);
  }
  out.push("To fix it, write \"the owner\" instead:");
  const kinds = new Set(findings.map((f) => f.kind));
  for (const kind of kinds) out.push(`  ${FIXES[kind]}`);
  if ([...kinds].some((k) => k.startsWith("commit-"))) out.push(`  ${PUSHED}`);
  return { code: 1, out };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const mode = process.argv[2];
  const stdin = mode === "push" || mode === "text" ? readFileSync(0, "utf8") : "";
  const result = run(process.argv.slice(2), process.env, stdin);
  // Workflow commands (::error) are read from stdout.
  const write = process.env.GITHUB_ACTIONS === "true" ? console.log : console.error;
  for (const line of result.out) write(line);
  process.exit(result.code);
}
