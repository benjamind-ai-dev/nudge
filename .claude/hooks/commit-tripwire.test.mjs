// Tests for commit-tripwire.mjs. Run: pnpm test:security-review
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze, check, hookProblem } from "./commit-tripwire.mjs";

const blocks = [
  "git commit --no-verify -m x",
  "git commit -m x --no-verify",
  "git commit --no-verif -m x",
  "git commit -n -m x",
  "git commit -anm x",
  "git commit -a -n",
  "git -C apps commit --no-verify -m x",
  "/usr/bin/git commit -n -m x",
  "git add . && git commit --no-verify -m x",
  "bash -c 'cd x && git commit --no-verify -m y'",
  "eval git commit --no-verify -m x",
  "CLAUDECODE= git commit -m x",
  "CLAUDECODE=0 git commit -m x",
  "env -u CLAUDECODE git commit -m x",
  "env -i PATH=/usr/bin git commit -m x",
  "unset CLAUDECODE; git commit -m x",
  "export CLAUDECODE=0 && git commit -m x",
  "bash -lc 'git commit --no-verify -m x'",
  "bash -ec 'git commit -n -m x'",
  "time git commit -n -m x",
  "sudo -u root git commit -n -m x",
  "nice -n 5 git commit --no-verify -m x",
  "nohup git commit -n -m x",
  "if git diff --cached --quiet; then :; else git commit -n -m wip; fi",
  "for f in a; do git commit -n -m $f; done",
  "{ git commit -n -m x; }",
  "echo `git commit -n -m x`",
  "git -c alias.ci='commit -n' ci -m x",
  "git -c alias.ci='!git commit --no-verify' ci",
  "CLAUDECODE=0; git commit -m x",
  "CLAUDECODE= && git commit -m x",
  "cat <<EOF\nhello\nEOF\ngit commit -n -m x",
  'cat <<< "x"\ngit commit -n -m x',
  "echo $((1<<2))\ngit commit -n -m x",
  'CLAUDECODE=0 bash -c "git commit -m x"',
  'env -i bash -c "git commit -m x"',
  'unset CLAUDECODE; bash -c "git commit -m x"',
];

const allows = [
  "ls",
  "git commit -m x",
  "git commit -am x",
  'git commit -m "skip --no-verify docs"',
  "git commit -m 'never use -n here'",
  'git commit -m "doc: hook needs CLAUDECODE=1"',
  "git commit -mno-verify",
  "git commit -m -n",
  "git commit -F notes-n.txt",
  'git commit -q -m "$(cat <<\'EOF\'\nfix: the tripwire blocks --no-verify\n\nunset CLAUDECODE is caught too\nEOF\n)"',
  "CLAUDECODE=1 git commit -m x",
  "git log --no-verify",
  "git push --no-verify", // the push guard's job
  "echo git commit --no-verify",
  "grep -rn 'commit --no-verify' .",
  "git commit -- -n",
  "git commit -uno -m x",
  "git commit -SABCDEFn -m x",
  "time git commit -m x",
  "sudo -u root git commit -m x",
  "if git diff --cached --quiet; then :; else git commit -m wip; fi",
  "git -c alias.ci='commit -v' ci -m x",
  "bash -lc 'git commit -m x'",
  "git commit -F - <<EOF\nfix\n\ngit commit -n is blocked now\nunset CLAUDECODE too\nEOF",
  "git commit -F - <<'EOF'\ngit commit --no-verify\nEOF",
  "git commit -F - <<-EOF\n\tgit commit -n\n\tEOF",
  "git commit -m x # --no-verify",
  "# git commit --no-verify\ngit commit -m x",
  "CLAUDECODE=1; git commit -m x",
];

test("blocks commits that skip the security review", () => {
  for (const cmd of blocks) assert.ok(check(cmd), `should block: ${cmd}`);
});

test("allows normal commits and text that only mentions the flags", () => {
  for (const cmd of allows) assert.equal(check(cmd), null, `should allow: ${cmd}`);
});

test("knows which directory each commit runs in", () => {
  assert.deepEqual(analyze("git commit -m x", "/repo").dirs, ["/repo"]);
  assert.deepEqual(analyze("cd apps/web && git commit -m x", "/repo").dirs, ["/repo/apps/web"]);
  assert.deepEqual(analyze("git -C ../other commit -m x", "/repo").dirs, ["/other"]);
  assert.deepEqual(analyze("bash -c 'cd /w && git commit -m x'", "/repo").dirs, ["/w"]);
  assert.deepEqual(analyze("git log", "/repo").dirs, []);
  assert.deepEqual(analyze("(cd /tmp && git status); git commit -m x", "/repo").dirs, ["/repo"]);
  assert.deepEqual(analyze("cd a && cd - && git commit -m x", "/repo").dirs, ["/repo"]);
  assert.deepEqual(analyze('cat <<< "x"\ngit commit -m x', "/repo").dirs, ["/repo"]);
});

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "tripwire-test-"));
  const g = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  return { dir, g, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("hookProblem: refuses a checkout of this project where the review would not run", () => {
  const project = makeRepo();
  const other = makeRepo();
  try {
    // No .githooks/pre-commit: a branch from before the review.
    assert.match(hookProblem(project.dir, project.dir), /predates it/);

    mkdirSync(path.join(project.dir, ".githooks"));
    writeFileSync(path.join(project.dir, ".githooks", "pre-commit"), "#!/bin/bash\n");
    chmodSync(path.join(project.dir, ".githooks", "pre-commit"), 0o755);
    // The file is there, but git isn't pointed at it.
    assert.match(hookProblem(project.dir, project.dir), /isn't using its own .githooks/);

    project.g("config", "core.hooksPath", ".githooks");
    assert.equal(hookProblem(project.dir, project.dir), null);
    assert.equal(hookProblem(path.join(project.dir, ".githooks"), project.dir), null); // from a subdir

    // A linked worktree, with hooksPath set as an absolute path to the main
    // checkout's .githooks (shared by all worktrees): fine.
    project.g("config", "user.email", "t@example.com");
    project.g("config", "user.name", "t");
    project.g("add", ".githooks");
    project.g("commit", "-q", "-m", "hooks");
    project.g("config", "core.hooksPath", path.join(project.dir, ".githooks"));
    const wt = path.join(project.dir, "..", `${path.basename(project.dir)}-wt`);
    project.g("worktree", "add", "-q", "--detach", wt);
    try {
      assert.equal(hookProblem(wt, project.dir), null);
    } finally {
      project.g("worktree", "remove", "--force", wt);
    }

    // Another repo (different project), or not a repo at all: not our business.
    assert.equal(hookProblem(other.dir, project.dir), null);
    assert.equal(hookProblem(tmpdir(), project.dir), null);
  } finally {
    project.cleanup();
    other.cleanup();
  }
});

test("as a hook: exit 2 with the reason on a block, silent otherwise", () => {
  const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), "commit-tripwire.mjs");
  const run = (command) =>
    spawnSync("node", [hook], {
      input: JSON.stringify({ cwd: tmpdir(), tool_input: { command } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: tmpdir() },
      encoding: "utf8",
    });
  const blocked = run("git commit --no-verify -m x");
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /Commit guard: --no-verify/);
  const allowed = run("git commit -m x");
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stderr, "");
});
