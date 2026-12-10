#!/bin/bash
# Tests for require-review-before-push.sh and scripts/mark-reviewed.mjs.
# Run: bash .claude/hooks/require-review-before-push.test.sh  (also in `pnpm verify`)
# Uses throwaway git repos; never touches the real one.

set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
HOOK="$HERE/require-review-before-push.sh"
MARK="$ROOT/scripts/mark-reviewed.mjs"

BASE="$(cd "$(mktemp -d)" && pwd -P)"
TMP="$BASE/repo"
WT="$BASE/wt"
cleanup() { chmod -R u+w "$BASE" 2>/dev/null; rm -r "$BASE"; }
trap cleanup EXIT

g() { git -C "$1" "${@:2}"; }
mkdir "$TMP"
g "$TMP" init -q -b main
g "$TMP" config user.email "test@example.com"
g "$TMP" config user.name "test"
echo one > "$TMP/a.txt"
g "$TMP" add a.txt
g "$TMP" commit -q -m one
# An unreviewed branch next to main.
g "$TMP" checkout -q -b other
echo other > "$TMP/b.txt"; g "$TMP" add b.txt; g "$TMP" commit -q -m other
g "$TMP" checkout -q main
# A worktree with its own unreviewed commit.
g "$TMP" worktree add -q -b wtb "$WT"
echo wt > "$WT/c.txt"; g "$WT" add c.txt; g "$WT" commit -q -m wt

pass=0
fail=0

# run_hook <command> [cwd] → sets STATUS and ERR
run_hook() {
  local payload
  payload="$(node -e 'process.stdout.write(JSON.stringify({tool_name:"Bash",cwd:process.argv[2],tool_input:{command:process.argv[1]}}))' "$1" "${2:-$TMP}")"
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
allowed() { run_hook "$1" "${3:-}"; expect "$2" 0; }
blocked() { run_hook "$1" "${3:-}"; expect "$2" 2; }

echo "# not a push"
allowed "git status" "non-push command"
allowed "git commit -m \"block git push until reviewed
git push needs a fresh review\"" "commit message mentioning git push"
allowed "echo 'git push' && git status" "'git push' inside quotes"
allowed "git commit -F - <<EOF
msg
git push later
EOF" "heredoc line starting with git push"
allowed "git commit -m \"\$(cat <<'EOF'
fix: thing \"quoted\"
git push later
EOF
)\"" "Claude-style \$(cat <<'EOF') commit message"

echo "# no review recorded: every way of pushing is blocked"
blocked "git push -u origin feat/x" "plain push"
blocked "cd /tmp && git push origin x" "push after &&"
blocked "git -C $TMP push" "git -C <dir> push"
blocked "git -C \"\$DIR\" push" "git -C with an unknown \$VAR dir (fails closed)"
blocked "git -c core.x=1 push" "git -c k=v push"
blocked "git --no-pager push" "git --no-pager push"
blocked "(git push)" "push in a subshell"
blocked "{ git push; }" "push in a group"
blocked "env FOO=1 git push" "env FOO=1 git push"
blocked "FOO=1 git push" "VAR=1 git push"
blocked "command git push" "command git push"
blocked "bash -c \"git push\"" "bash -c \"git push\""
blocked "sh -lc 'git push origin x'" "sh -lc '...'"
blocked "eval git push" "eval git push"
blocked "echo \$(git push)" "push inside \$(...)"
blocked "/usr/bin/git push" "git by full path"

echo "# pushes that send no commits"
allowed "git push origin --delete old-branch" "--delete"
allowed "git push origin :old-branch" ":ref deletion"

echo "# main reviewed"
(cd "$TMP" && node "$MARK" >/dev/null)
allowed "git push -u origin main" "push reviewed branch by name"
allowed "git push" "push reviewed HEAD"
allowed "git push origin HEAD:refs/heads/x" "push HEAD:ref"
allowed "git push --force-with-lease -o ci.skip origin main" "options with values"
blocked "git push origin other" "push another (unreviewed) branch"
blocked "git push origin main other" "one of several refspecs unreviewed"
blocked "git push --all" "--all"
blocked "git push origin --tags" "--tags"
blocked "git push --mirror" "--mirror"
blocked "git -C $WT push" "-C into an unreviewed worktree"
blocked "cd $WT && git push" "cd into an unreviewed worktree"
blocked "git push" "cwd is an unreviewed worktree" "$WT"

echo "# worktree reviewed"
(cd "$WT" && node "$MARK" >/dev/null)
allowed "git -C $WT push" "-C into the reviewed worktree"
allowed "cd $WT && git push -u origin wtb" "cd into the reviewed worktree"
allowed "git push" "cwd is the reviewed worktree" "$WT"

echo "# a commit after the review"
echo two > "$TMP/a.txt"
g "$TMP" commit -q -am two
blocked "git push" "new unreviewed commit on main"

echo "# fails closed"
ERR="$(printf 'not json' | CLAUDE_PROJECT_DIR="$TMP" bash "$HOOK" 2>&1 >/dev/null)"
STATUS=$?
expect "unreadable hook input blocks" 2

echo "# mark-reviewed"
echo dirty > "$TMP/a.txt"
ERR="$(cd "$TMP" && node "$MARK" 2>&1 >/dev/null)"
STATUS=$?
expect "refuses with uncommitted changes" 1
case "$ERR" in *uncommitted*) ;; *) fail=$((fail + 1)); echo "FAIL - refusal explains uncommitted changes: $ERR";; esac

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
