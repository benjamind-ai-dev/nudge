#!/bin/bash
# Tests for require-review-before-push.sh and scripts/mark-reviewed.mjs.
# Run: bash .claude/hooks/require-review-before-push.test.sh
# Uses a throwaway git repo; never touches the real one.

set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
HOOK="$HERE/require-review-before-push.sh"
MARK="$ROOT/scripts/mark-reviewed.mjs"

TMP="$(mktemp -d)"
cleanup() { chmod -R u+w "$TMP" 2>/dev/null; rm -r "$TMP"; }
trap cleanup EXIT

git -C "$TMP" init -q
git -C "$TMP" config user.email "test@example.com"
git -C "$TMP" config user.name "test"
echo one > "$TMP/a.txt"
git -C "$TMP" add a.txt
git -C "$TMP" commit -q -m one

pass=0
fail=0

# run_hook <command> → sets STATUS and ERR
run_hook() {
  local payload
  payload="$(jq -n --arg c "$1" '{tool_name:"Bash", tool_input:{command:$c}}')"
  ERR="$(printf '%s' "$payload" | CLAUDE_PROJECT_DIR="$TMP" bash "$HOOK" 2>&1 >/dev/null)"
  STATUS=$?
}

expect() {
  local name="$1" want="$2"
  if [ "$STATUS" -eq "$want" ]; then
    pass=$((pass + 1)); echo "ok   - $name"
  else
    fail=$((fail + 1)); echo "FAIL - $name (exit $STATUS, want $want) $ERR"
  fi
}

run_hook "git status"
expect "non-push command is allowed" 0

run_hook "git commit -m \"block git push until reviewed
git push needs a fresh review\""
expect "commit whose message mentions git push is allowed" 0

run_hook "echo 'git push' && git status"
expect "'git push' inside a quoted string is not a push" 0

run_hook "cd /tmp && git push origin x"
expect "push after && is blocked" 2

run_hook "git push -u origin feat/x"
expect "push with no review record is blocked" 2
case "$ERR" in *review*) ;; *) fail=$((fail + 1)); echo "FAIL - block message mentions review: $ERR";; esac

run_hook "git -C $TMP push -u origin feat/x"
expect "'git -C <dir> push' is recognised and blocked" 2

(cd "$TMP" && node "$MARK" >/dev/null)
run_hook "git push -u origin feat/x"
expect "push of the reviewed commit is allowed" 0

echo two > "$TMP/a.txt"
git -C "$TMP" commit -q -am two
run_hook "git push"
expect "push after a new unreviewed commit is blocked" 2

echo dirty > "$TMP/a.txt"
ERR="$(cd "$TMP" && node "$MARK" 2>&1 >/dev/null)"
STATUS=$?
expect "mark-reviewed refuses with uncommitted changes" 1
case "$ERR" in *uncommitted*) ;; *) fail=$((fail + 1)); echo "FAIL - refusal explains uncommitted changes: $ERR";; esac

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
