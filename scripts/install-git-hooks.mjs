#!/usr/bin/env node
// Points git at the repo's hooks (.githooks): `.githooks/pre-push` checks that
// Claude only pushes reviewed commits, and `.githooks/pre-commit` runs a
// security review of Claude's commits. Run by `pnpm install` (prepare).
//
// - Outside a git checkout (CI/Railway build images) it does nothing.
// - If a developer already set core.hooksPath to something else, it keeps
//   theirs and warns, rather than silently switching their hooks off.

import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

let top;
try {
  top = git("rev-parse", "--show-toplevel"); // throws outside a work tree (bare repo, inside .git)
} catch {
  process.exit(0);
}

let current = "";
try {
  current = git("config", "--get", "core.hooksPath");
} catch {
  /* unset */
}

const own = join(top, ".githooks");
const resolvesToOwn = (p) => {
  try {
    return realpathSync(p) === realpathSync(own);
  } catch {
    return false;
  }
};

if (current === "" || current === ".githooks") {
  git("config", "core.hooksPath", ".githooks");
} else if (resolvesToOwn(current)) {
  // Already this repo's own .githooks by absolute path: active, leave it.
} else {
  process.stderr.write(
    `warning: core.hooksPath is "${current}", so .githooks/pre-push (review-before-push) and .githooks/pre-commit (security review) are not active.\n` +
      "Chain them from your hooks, or run: git config core.hooksPath .githooks\n",
  );
}
