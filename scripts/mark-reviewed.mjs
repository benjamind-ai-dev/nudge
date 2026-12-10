#!/usr/bin/env node
// Records that the current commit (HEAD) passed a fresh-context code review.
// Run it right after /code-review on `main...HEAD` comes back and its
// findings are dealt with, and never without a review. The git pre-push hook
// (.githooks/pre-push) refuses any push by Claude that sends a commit other
// than this one, so a commit added after the review must be reviewed again.
//
// Usage: node scripts/mark-reviewed.mjs
// The record lives in this checkout's (or worktree's) git dir, never
// committed: <git-dir>/nudge-reviewed-head

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

const dirty = git("status", "--porcelain", "--untracked-files=no");
if (dirty) {
  process.stderr.write(
    "Refusing to mark as reviewed: there are uncommitted changes.\n" +
      "Commit them and have the review cover them first.\n",
  );
  process.exit(1);
}

const head = git("rev-parse", "HEAD");
const gitDir = git("rev-parse", "--absolute-git-dir");
writeFileSync(join(gitDir, "nudge-reviewed-head"), `${head}\n`);
process.stdout.write(`Marked ${head.slice(0, 7)} as reviewed.\n`);
