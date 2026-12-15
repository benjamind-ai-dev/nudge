// Tests for scripts/security-review.mjs and .githooks/pre-commit.
// The real reviewer (claude -p) is never called: tests pass a stub.
// Run: pnpm test:security-review
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, MAX_DIFF_CHARS, parseVerdict, stagedDiff } from "./security-review.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "secreview-test-"));
  const g = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  writeFileSync(path.join(dir, ".gitignore"), ".env\n");
  writeFileSync(path.join(dir, "tracked.ts"), "export const a = 1;\n");
  g("add", ".");
  g("commit", "-q", "-m", "init");
  return { dir, g, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const seen = () => {
  const calls = [];
  const reviewer = (diff) => {
    calls.push(diff);
    return null;
  };
  return { calls, reviewer };
};

test("reviews exactly the staged changes", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    writeFileSync(path.join(dir, "tracked.ts"), "export const a = 2; // UNSTAGED\n");
    writeFileSync(path.join(dir, "scratch.ts"), "UNTRACKED\n");
    mkdirSync(path.join(dir, "apps"));
    writeFileSync(path.join(dir, "apps", "new.ts"), "STAGED\n");
    g("add", "apps");
    const diff = stagedDiff(dir);
    assert.match(diff, /STAGED/);
    assert.doesNotMatch(diff, /UNSTAGED|UNTRACKED/);
  } finally {
    cleanup();
  }
});

test("a force-added ignored file is reviewed", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    writeFileSync(path.join(dir, ".env"), "RESEND_API_KEY=re_live_x\n");
    g("add", "-f", ".env");
    assert.match(stagedDiff(dir), /RESEND_API_KEY/);
  } finally {
    cleanup();
  }
});

test("lockfiles and snapshots are skipped, at any depth", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    mkdirSync(path.join(dir, "apps", "web", "__snapshots__"), { recursive: true });
    writeFileSync(path.join(dir, "pnpm-lock.yaml"), "LOCKFILE\n");
    writeFileSync(path.join(dir, "apps", "web", "__snapshots__", "a.test.tsx.snap"), "SNAPSHOT\n");
    writeFileSync(path.join(dir, "apps", "web", "real.ts"), "REAL\n");
    g("add", "-A");
    const diff = stagedDiff(dir);
    assert.match(diff, /REAL/);
    assert.doesNotMatch(diff, /LOCKFILE|SNAPSHOT/);
  } finally {
    cleanup();
  }
});

test("nothing staged: passes without calling the reviewer", () => {
  const { dir, cleanup } = makeRepo();
  try {
    const { calls, reviewer } = seen();
    assert.equal(check(dir, reviewer), null);
    assert.equal(calls.length, 0);
  } finally {
    cleanup();
  }
});

test("the reviewer's verdict decides", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    writeFileSync(path.join(dir, "x.ts"), "X\n");
    g("add", "x.ts");
    assert.equal(check(dir, () => null), null);
    assert.equal(check(dir, () => "SECURITY: bad"), "SECURITY: bad");
  } finally {
    cleanup();
  }
});

test("an oversized diff is refused, not truncated", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    writeFileSync(path.join(dir, "big.ts"), "x".repeat(MAX_DIFF_CHARS + 10) + "\n");
    g("add", "big.ts");
    const { calls, reviewer } = seen();
    assert.match(check(dir, reviewer), /over the .* limit/);
    assert.equal(calls.length, 0);
  } finally {
    cleanup();
  }
});

test("a merge commit is not sent for review", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    g("checkout", "-q", "-b", "other");
    writeFileSync(path.join(dir, "tracked.ts"), "export const a = 'other';\n");
    g("commit", "-q", "-am", "other");
    g("checkout", "-q", "main");
    writeFileSync(path.join(dir, "tracked.ts"), "export const a = 'main';\n");
    g("commit", "-q", "-am", "main");
    spawnSync("git", ["merge", "other"], { cwd: dir }); // conflicts: MERGE_HEAD stays
    writeFileSync(path.join(dir, "tracked.ts"), "export const a = 'resolved';\n");
    g("add", "tracked.ts");
    const { calls, reviewer } = seen();
    assert.equal(check(dir, reviewer), null);
    assert.equal(calls.length, 0);
  } finally {
    cleanup();
  }
});

test("parseVerdict copes with braces in the reason and text around the JSON", () => {
  assert.deepEqual(parseVerdict('{"decision":"block","reason":"SECURITY: findFirst({ id }) lacks businessId"}'), {
    decision: "block",
    reason: "SECURITY: findFirst({ id }) lacks businessId",
  });
  assert.deepEqual(parseVerdict('Looks fine.\n{"decision": "allow", "reason": "ok"}'), { decision: "allow", reason: "ok" });
  assert.equal(parseVerdict("no idea"), null);
  assert.equal(parseVerdict('{"decision":"maybe"}'), null);
});

test("pre-commit hook: commits by a person skip the review", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    writeFileSync(path.join(dir, "x.ts"), "X\n");
    g("add", "x.ts");
    const env = { ...process.env };
    delete env.CLAUDECODE;
    const r = spawnSync("bash", [path.join(ROOT, ".githooks", "pre-commit")], { cwd: dir, env, encoding: "utf8" });
    assert.equal(r.status, 0);
  } finally {
    cleanup();
  }
});

test("pre-commit hook: Claude's commit refuses when the review cannot run", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    // The temp repo has no scripts/security-review.mjs, so node fails: the commit must not pass.
    writeFileSync(path.join(dir, "x.ts"), "X\n");
    g("add", "x.ts");
    const r = spawnSync("bash", [path.join(ROOT, ".githooks", "pre-commit")], {
      cwd: dir,
      env: { ...process.env, CLAUDECODE: "1" },
      encoding: "utf8",
    });
    assert.notEqual(r.status, 0);
  } finally {
    cleanup();
  }
});
