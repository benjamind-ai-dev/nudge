// Tests for scripts/security-review.mjs and .githooks/pre-commit.
// The real reviewer (claude -p) is never called: tests pass a stub.
// Run: pnpm test:security-review
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, MAX_DIFF_CHARS, parseVerdict, review, stagedDiff } from "./security-review.mjs";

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

test("lockfiles are skipped at any depth; snapshots are reviewed", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    mkdirSync(path.join(dir, "apps", "web", "__snapshots__"), { recursive: true });
    writeFileSync(path.join(dir, "pnpm-lock.yaml"), "LOCKFILE\n");
    writeFileSync(path.join(dir, "apps", "web", "__snapshots__", "a.test.tsx.snap"), "SNAPSHOT\n");
    writeFileSync(path.join(dir, "apps", "web", "real.ts"), "REAL\n");
    g("add", "-A");
    const diff = stagedDiff(dir);
    assert.match(diff, /REAL/);
    assert.match(diff, /SNAPSHOT/);
    assert.doesNotMatch(diff, /LOCKFILE/);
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

function divergedRepo() {
  const repo = makeRepo();
  const { dir, g } = repo;
  writeFileSync(path.join(dir, "shared.ts"), "export const s = 0;\n");
  g("add", "shared.ts");
  g("commit", "-q", "-m", "shared");
  g("checkout", "-q", "-b", "other");
  writeFileSync(path.join(dir, "tracked.ts"), "export const a = 'other';\n");
  writeFileSync(path.join(dir, "from-other.ts"), "FROM_OTHER_BRANCH\n");
  g("add", "-A");
  g("commit", "-q", "-m", "other");
  g("checkout", "-q", "main");
  writeFileSync(path.join(dir, "tracked.ts"), "export const a = 'main';\n");
  g("commit", "-q", "-am", "main");
  return repo;
}

test("a merge: reviews the conflict resolution, not the other branch's commits", () => {
  const { dir, g, cleanup } = divergedRepo();
  try {
    spawnSync("git", ["merge", "other"], { cwd: dir }); // conflict in tracked.ts: MERGE_HEAD stays
    writeFileSync(path.join(dir, "tracked.ts"), "export const a = 'RESOLVED_BY_HAND';\n");
    g("add", "tracked.ts");
    const diff = stagedDiff(dir);
    assert.match(diff, /RESOLVED_BY_HAND/);
    assert.doesNotMatch(diff, /FROM_OTHER_BRANCH/);
  } finally {
    cleanup();
  }
});

test("a merge: extra changes staged into it are reviewed", () => {
  const { dir, g, cleanup } = divergedRepo();
  try {
    g("checkout", "-q", "other");
    writeFileSync(path.join(dir, "tracked.ts"), "export const a = 'main';\n"); // no conflict this time
    g("commit", "-q", "-am", "align");
    g("checkout", "-q", "main");
    g("merge", "--no-commit", "--no-ff", "other");
    writeFileSync(path.join(dir, "shared.ts"), "export const s = 'SNUCK_INTO_MERGE';\n");
    g("add", "shared.ts");
    const diff = stagedDiff(dir);
    assert.match(diff, /SNUCK_INTO_MERGE/);
    assert.doesNotMatch(diff, /FROM_OTHER_BRANCH/);
  } finally {
    cleanup();
  }
});

/** A stand-in for the claude CLI: reads the prompt, then runs `body`. */
function stubBin(body) {
  const dir = mkdtempSync(path.join(tmpdir(), "secreview-bin-"));
  const bin = path.join(dir, "claude");
  writeFileSync(bin, `#!/bin/bash\ncat > /dev/null\n${body}\n`);
  chmodSync(bin, 0o755);
  return { bin, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("review: the verdict comes from the CLI's JSON result", () => {
  const allow = stubBin(`echo '{"result":"{\\"decision\\":\\"allow\\",\\"reason\\":\\"ok\\"}"}'`);
  const block = stubBin(`echo '{"result":"{\\"decision\\":\\"block\\",\\"reason\\":\\"SECURITY: key\\"}"}'`);
  try {
    assert.equal(review("diff", allow.bin), null);
    assert.equal(review("diff", block.bin), "SECURITY: key");
  } finally {
    allow.cleanup();
    block.cleanup();
  }
});

test("review: fails closed whenever it gets no clear allow", () => {
  const cases = [
    ["missing CLI", null, /not on PATH/],
    ["non-zero exit", "echo boom >&2; exit 3", /exited 3.*boom/],
    ["API error", `echo '{"is_error":true,"result":"rate limited"}'`, /failed: rate limited/],
    ["not JSON", "echo garbage", /unreadable output/],
    ["no verdict", `echo '{"result":"looks fine to me"}'`, /no verdict/],
    ["killed", "kill -9 $$", /killed \(SIGKILL\)/],
  ];
  for (const [name, body, expected] of cases) {
    const stub = body === null ? { bin: "/nonexistent/claude", cleanup: () => {} } : stubBin(body);
    try {
      assert.match(review("diff", stub.bin) ?? "PASSED", expected, name);
    } finally {
      stub.cleanup();
    }
  }
});

test("parseVerdict copes with braces in the reason and text around the JSON", () => {
  assert.deepEqual(parseVerdict('{"decision":"block","reason":"SECURITY: findFirst({ id }) lacks businessId"}'), {
    decision: "block",
    reason: "SECURITY: findFirst({ id }) lacks businessId",
  });
  assert.deepEqual(parseVerdict('Looks fine.\n{"decision": "allow", "reason": "ok"}'), { decision: "allow", reason: "ok" });
  assert.equal(
    parseVerdict('{"decision":"block","reason":"SECURITY: key"}\n{"decision":"allow","reason":"ok"}').decision,
    "block",
  );
  assert.equal(
    parseVerdict('{"decision":"allow","reason":"ok"}\n{"decision":"block","reason":"SECURITY: key"}').decision,
    "block",
  );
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

test("pre-commit hook: runs the committed reviewer, not an edited working copy", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    mkdirSync(path.join(dir, "scripts"));
    const script = path.join(dir, "scripts", "security-review.mjs");
    writeFileSync(
      script,
      'export function main() { process.stderr.write("COMMITTED_REVIEWER"); process.exitCode = 1; }\n',
    );
    g("add", "scripts");
    g("commit", "-q", "-m", "reviewer");
    writeFileSync(script, "export function main() {} // edited: lets everything through\n");
    writeFileSync(path.join(dir, "x.ts"), "X\n");
    g("add", "x.ts");
    const r = spawnSync("bash", [path.join(ROOT, ".githooks", "pre-commit")], {
      cwd: dir,
      env: { ...process.env, CLAUDECODE: "1" },
      encoding: "utf8",
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /COMMITTED_REVIEWER/);
  } finally {
    cleanup();
  }
});

// Regression: on macOS the hook's temp dir is behind a symlink, and an
// "am I run directly?" check made the real reviewer exit 0 without reviewing.
// This runs the real committed reviewer through the hook with no claude CLI on
// PATH: it must actually reach the review and refuse.
test("pre-commit hook: the real committed reviewer runs and fails closed", () => {
  const { dir, g, cleanup } = makeRepo();
  try {
    mkdirSync(path.join(dir, "scripts"));
    writeFileSync(
      path.join(dir, "scripts", "security-review.mjs"),
      readFileSync(path.join(ROOT, "scripts", "security-review.mjs")),
    );
    g("add", "scripts");
    g("commit", "-q", "-m", "reviewer");
    writeFileSync(path.join(dir, "x.ts"), "X\n");
    g("add", "x.ts");
    // Only node from its own dir: a global `claude` (nvm, Volta) often sits next to it.
    const binDir = path.join(dir, ".bin");
    mkdirSync(binDir);
    symlinkSync(process.execPath, path.join(binDir, "node"));
    const noClaudePath = [binDir, "/usr/bin", "/bin"].join(":");
    const r = spawnSync("bash", [path.join(ROOT, ".githooks", "pre-commit")], {
      cwd: dir,
      env: { ...process.env, CLAUDECODE: "1", PATH: noClaudePath },
      encoding: "utf8",
    });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /claude CLI is not on PATH/);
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
