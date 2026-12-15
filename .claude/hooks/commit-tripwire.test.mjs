// Tests for commit-tripwire.mjs. Run: pnpm test:security-review
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "./commit-tripwire.mjs";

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
];

test("blocks commits that skip the security review", () => {
  for (const cmd of blocks) assert.ok(check(cmd), `should block: ${cmd}`);
});

test("allows normal commits and text that only mentions the flags", () => {
  for (const cmd of allows) assert.equal(check(cmd), null, `should allow: ${cmd}`);
});

test("as a hook: exit 2 with the reason on a block, silent otherwise", () => {
  const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), "commit-tripwire.mjs");
  const run = (command) =>
    spawnSync("node", [hook], { input: JSON.stringify({ tool_input: { command } }), encoding: "utf8" });
  const blocked = run("git commit --no-verify -m x");
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /Commit guard: --no-verify/);
  const allowed = run("git commit -m x");
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stderr, "");
});
