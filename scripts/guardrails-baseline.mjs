#!/usr/bin/env node
// Regenerates packages/eslint-config/guardrail-baseline.json: the list of files that
// broke a guardrail rule before the rule existed.
//
// Ratchet: entries can only be removed. If a file+rule is not already in the baseline,
// the script fails. Fix the code instead. `--init` is only for creating the first baseline.
//
//   pnpm guardrails:baseline          # prune fixed entries, fail on new ones
//   pnpm guardrails:baseline --check  # same, but never write (for CI)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GUARDRAIL_RULE_IDS } from "../packages/eslint-config/guardrails.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = path.join(root, "packages/eslint-config/guardrail-baseline.json");
const APPS = ["apps/api", "apps/worker", "apps/web"];
const init = process.argv.includes("--init");
const check = process.argv.includes("--check");

function lintApp(app) {
  const cwd = path.join(root, app);
  let out;
  try {
    out = execFileSync("pnpm", ["exec", "eslint", "-f", "json", "src/"], {
      cwd,
      env: { ...process.env, GUARDRAILS_NO_BASELINE: "1" },
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    });
  } catch (err) {
    out = err.stdout; // eslint exits 1 when there are errors; the JSON is still there
  }
  return JSON.parse(out.toString());
}

const current = {};
for (const app of APPS) {
  for (const result of lintApp(app)) {
    const rel = path.relative(root, result.filePath).split(path.sep).join("/");
    for (const m of result.messages) {
      if (m.severity === 2 && GUARDRAIL_RULE_IDS.includes(m.ruleId)) {
        (current[rel] ??= new Set()).add(m.ruleId);
      }
    }
  }
}

const previous = existsSync(baselinePath)
  ? JSON.parse(readFileSync(baselinePath, "utf8"))
  : {};

const added = [];
for (const [file, rules] of Object.entries(current)) {
  for (const rule of rules) {
    if (!previous[file]?.includes(rule)) added.push(`${file}  (${rule})`);
  }
}

if (added.length && !init) {
  console.error(
    "Guardrail baseline would GROW. These are new violations. Fix them, don't baseline them:\n  " +
      added.join("\n  "),
  );
  process.exit(1);
}

const next = Object.fromEntries(
  Object.keys(current)
    .sort()
    .map((f) => [f, [...current[f]].sort()]),
);
const removed = Object.keys(previous).length - Object.keys(next).length;

if (check) {
  console.log(`Guardrail baseline OK (${Object.keys(next).length} files grandfathered).`);
  process.exit(0);
}

writeFileSync(baselinePath, JSON.stringify(next, null, 2) + "\n");
console.log(
  `Guardrail baseline: ${Object.keys(next).length} files grandfathered` +
    (removed > 0 ? `, ${removed} fixed and removed.` : "."),
);
