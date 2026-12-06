#!/bin/bash
# Stop hook: "done means proven".
# When Claude tries to end its turn with uncommitted code changes, run lint, typecheck,
# tests and the tenant-scope check for the packages it touched (plus their dependents).
# If anything fails, block the stop and hand Claude the errors so it keeps working.
#
# - Skips turns that changed no code (chat, docs, plans).
# - Skips if this exact diff already passed (no re-running on every chat turn).
# - Blocks at most once in a row (stop_hook_active): on a second failure it lets Claude
#   stop but warns you, so it can never loop forever.

set -uo pipefail

INPUT=$(cat)
PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(pwd)}"
cd "$PROJECT_DIR" || exit 0

STOP_HOOK_ACTIVE=$(printf '%s' "$INPUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).stop_hook_active===true))}catch{process.stdout.write("false")}})')

# Changed code files (staged, unstaged, untracked), ignoring docs and generated output.
CHANGED=$(git status --porcelain --untracked-files=all \
  | sed -E 's/^.. //; s/.* -> //' \
  | grep -E '^(apps|packages|scripts)/.*\.(ts|tsx|js|mjs|prisma|json)$' \
  | grep -vE '/(dist|node_modules|coverage)/' || true)

[ -z "$CHANGED" ] && exit 0

# Fingerprint the current diff; skip if it already passed.
CACHE_DIR="${TMPDIR:-/tmp}/nudge-verify"
mkdir -p "$CACHE_DIR"
FINGERPRINT=$( { git diff HEAD -- $CHANGED; for f in $CHANGED; do [ -f "$f" ] && cat "$f"; done; } | shasum | cut -d' ' -f1)
CACHE_FILE="$CACHE_DIR/$(printf '%s' "$PROJECT_DIR" | shasum | cut -d' ' -f1)"
[ -f "$CACHE_FILE" ] && [ "$(cat "$CACHE_FILE")" = "$FINGERPRINT" ] && exit 0

# Map changed paths to turbo filters. `...pkg` = pkg and everything that depends on it.
FILTERS=""
TOUCHES_BACKEND=false
for pkg_dir in $(printf '%s\n' "$CHANGED" | awk -F/ '$1=="apps"||$1=="packages"{print $1"/"$2}' | sort -u); do
  name=$(node -p "require('./$pkg_dir/package.json').name" 2>/dev/null) || continue
  FILTERS="$FILTERS --filter=...$name"
  case "$pkg_dir" in apps/api|apps/worker|packages/database) TOUCHES_BACKEND=true ;; esac
done
printf '%s\n' "$CHANGED" | grep -qE '^(scripts/|packages/eslint-config/)' && TOUCHES_BACKEND=true

LOG=$(mktemp)
STATUS=0
if [ -n "$FILTERS" ]; then
  pnpm turbo run lint typecheck test $FILTERS --output-logs=errors-only >"$LOG" 2>&1 || STATUS=1
fi
if [ "$TOUCHES_BACKEND" = true ]; then
  node scripts/check-tenant-scope.mjs >>"$LOG" 2>&1 || STATUS=1
fi

if [ "$STATUS" -eq 0 ]; then
  printf '%s' "$FINGERPRINT" >"$CACHE_FILE"
  rm -f "$LOG"
  exit 0
fi

TAIL=$(grep -vE '^\s*$' "$LOG" | tail -60)
rm -f "$LOG"

if [ "$STOP_HOOK_ACTIVE" = "true" ]; then
  node -e 'process.stdout.write(JSON.stringify({systemMessage: "⚠️ Verification still failing after a retry. Claude stopped anyway; check `pnpm verify`.\n\n" + process.argv[1]}))' "$TAIL"
  exit 0
fi

node -e 'process.stdout.write(JSON.stringify({decision: "block", reason: "Not done: verification failed for the packages you changed (lint/typecheck/test/tenant-scope). Fix it, or if a failure is unrelated to your change (e.g. docker not running), say so explicitly. Do not weaken or skip checks.\n\n" + process.argv[1]}))' "$TAIL"
exit 0
