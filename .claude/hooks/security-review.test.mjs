// Tests for security-review.mjs (no network: the claude -p call is never reached here).
// Run: node --test .claude/hooks/security-review.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { collectDiff, MAX_DIFF_CHARS, parseGitCalls, parseVerdict, run } from "./security-review.mjs";

const ROOT = "/repo";

test("plain commands are not commits", () => {
  for (const cmd of [
    "ls",
    "git log --oneline | grep commit",
    "echo 'git commit -m x'",
    "git commit-tree abc",
    "grep -rn 'git commit' .",
  ]) {
    assert.equal(parseGitCalls(cmd, ROOT).commits.length, 0, cmd);
  }
});

test("finds git commit in its common forms", () => {
  for (const cmd of [
    "git commit -m x",
    "git add a && git commit -m x",
    "GIT_COMMITTER_DATE=now git commit -am 'x'",
    "env FOO=1 git commit -m x",
    "/usr/bin/git commit -m x",
    "git --no-pager commit -m x",
    "git -c user.name=a commit -m x",
    "true; git commit -m x",
    'git commit -q -m "$(cat <<\'EOF\'\nsubject\n\nbody\nEOF\n)"',
  ]) {
    assert.equal(parseGitCalls(cmd, ROOT).commits.length, 1, cmd);
  }
});

test("tracks the directory the commit runs in", () => {
  assert.equal(parseGitCalls("git -C sub/dir commit -m x", ROOT).commits[0].dir, "/repo/sub/dir");
  assert.equal(parseGitCalls('git -C "/a b" commit -m x', ROOT).commits[0].dir, "/a b");
  assert.equal(parseGitCalls("cd .claude/worktrees/foo && git commit -am x", ROOT).commits[0].dir, "/repo/.claude/worktrees/foo");
  assert.equal(parseGitCalls("cd /elsewhere && cd .. && git commit -m x", ROOT).commits[0].dir, "/");
});

test("reads -a, combined short flags and messages that look like flags", () => {
  assert.equal(parseGitCalls("git commit -am x", ROOT).commits[0].all, true);
  assert.equal(parseGitCalls("git commit --all -m x", ROOT).commits[0].all, true);
  assert.equal(parseGitCalls("git commit -m x", ROOT).commits[0].all, false);
  const c = parseGitCalls("git commit -m -a", ROOT).commits[0];
  assert.equal(c.all, false);
  assert.deepEqual(c.paths, []);
  assert.deepEqual(parseGitCalls("git commit -m x -- a.ts b.ts", ROOT).commits[0].paths, ["a.ts", "b.ts"]);
});

test("reads git add paths and flags", () => {
  const { adds } = parseGitCalls("git add apps/web 'a b.ts' && git add -A && git add -u && git commit -m x", ROOT);
  assert.deepEqual(adds.map((a) => [a.paths, a.all, a.update]), [
    [["apps/web", "a b.ts"], false, false],
    [[], true, false],
    [[], false, true],
  ]);
});

test("parseVerdict copes with braces in the reason and chatter around the JSON", () => {
  assert.deepEqual(parseVerdict('{"decision":"block","reason":"SECURITY: findFirst({ id }) lacks businessId"}'), {
    decision: "block",
    reason: "SECURITY: findFirst({ id }) lacks businessId",
  });
  assert.deepEqual(parseVerdict('Looks fine.\n{"decision": "allow", "reason": "ok"}'), { decision: "allow", reason: "ok" });
  assert.equal(parseVerdict("no idea"), null);
  assert.equal(parseVerdict('{"decision":"maybe"}'), null);
});

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "secreview-test-"));
  const g = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  g("init", "-q");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  writeFileSync(path.join(dir, "tracked.ts"), "export const a = 1;\n");
  g("add", ".");
  g("commit", "-q", "-m", "init");
  return { dir, g, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("collectDiff reviews only what the commit records", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    writeFileSync(path.join(dir, "tracked.ts"), "export const a = 2; // UNSTAGED\n");
    writeFileSync(path.join(dir, "staged.ts"), "STAGED\n");
    g("add", "staged.ts");
    writeFileSync(path.join(dir, "scratch.ts"), "UNTRACKED_SCRATCH\n");
    mkdirSync(path.join(dir, "apps"));
    writeFileSync(path.join(dir, "apps", "new.ts"), "NEW_IN_APPS\n");
    writeFileSync(path.join(dir, "pnpm-lock.yaml"), "LOCKFILE\n");

    const plain = collectDiff(parseGitCalls("git commit -m x", dir));
    assert.match(plain, /STAGED/);
    assert.doesNotMatch(plain, /UNSTAGED|UNTRACKED_SCRATCH|NEW_IN_APPS/);

    const withAdd = collectDiff(parseGitCalls("git add apps && git commit -m x", dir));
    assert.match(withAdd, /NEW_IN_APPS/);
    assert.doesNotMatch(withAdd, /UNTRACKED_SCRATCH|UNSTAGED/);

    const all = collectDiff(parseGitCalls("git commit -am x", dir));
    assert.match(all, /UNSTAGED/);
    assert.doesNotMatch(all, /UNTRACKED_SCRATCH/);

    const addAll = collectDiff(parseGitCalls("git add -A && git commit -m x", dir));
    assert.match(addAll, /UNTRACKED_SCRATCH/);
    assert.doesNotMatch(addAll, /LOCKFILE/);
  } finally {
    cleanup();
  }
});

test("collectDiff follows cd and -C into another repo", () => {
  const main = makeRepo();
  const other = makeRepo();
  try {
    writeFileSync(path.join(other.dir, "x.ts"), "OTHER_REPO\n");
    other.g("add", "x.ts");
    assert.match(collectDiff(parseGitCalls(`cd ${other.dir} && git commit -m x`, main.dir)), /OTHER_REPO/);
    assert.match(collectDiff(parseGitCalls(`git -C ${other.dir} commit -m x`, main.dir)), /OTHER_REPO/);
    assert.equal(collectDiff(parseGitCalls("git commit -m x", main.dir)), "");
  } finally {
    main.cleanup();
    other.cleanup();
  }
});

test("run stays silent for non-commits and empty commits, and refuses an oversized diff", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    assert.equal(run({ cwd: dir, tool_input: { command: "ls" } }), null);
    assert.equal(run({ cwd: dir, tool_input: { command: "git commit -m x" } }), null);
    writeFileSync(path.join(dir, "big.ts"), "x".repeat(MAX_DIFF_CHARS + 10) + "\n");
    g("add", "big.ts");
    assert.match(run({ cwd: dir, tool_input: { command: "git commit -m x" } }), /over the .* limit/);
  } finally {
    cleanup();
  }
});
