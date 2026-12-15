#!/bin/bash
# Tests for the review-before-push guard:
#   .githooks/pre-push                         (git hook: checks every pushed commit)
#   .claude/hooks/require-review-before-push.sh (Claude hook: blocks bypasses)
#   scripts/mark-reviewed.mjs                  (records the reviewed commit)
# Run: bash .claude/hooks/require-review-before-push.test.sh  (also in pnpm verify + CI)
# Uses throwaway repos and a throwaway bare remote; never touches the real ones.

set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
CLAUDE_HOOK="$HERE/require-review-before-push.sh"
MARK="$ROOT/scripts/mark-reviewed.mjs"

BASE="$(cd "$(mktemp -d)" && pwd -P)"
REMOTE="$BASE/remote.git"
TMP="$BASE/repo"
WT="$BASE/wt"
OLD="$BASE/old"
BARE_REPO="$BASE/no-hooks"
FAKE="$BASE/fake-hooks"
cleanup() { chmod -R u+w "$BASE" 2>/dev/null; rm -r "$BASE"; }
trap cleanup EXIT

g() { git -C "$1" "${@:2}"; }
commit() { echo "$2" > "$1/$2.txt"; g "$1" add "$2.txt"; g "$1" commit -q -m "$2"; }

# Like the real repo: .githooks is committed and core.hooksPath is relative,
# and there is an old commit from before the hooks existed.
git init -q --bare "$REMOTE"
mkdir "$TMP"
g "$TMP" init -q -b main
g "$TMP" config user.email "test@example.com"
g "$TMP" config user.name "test"
g "$TMP" remote add origin "$REMOTE"
commit "$TMP" one
g "$TMP" tag before-guard
# Only pre-push: this suite tests the push guard, and the pre-commit security
# review would call claude -p on every test commit (tested in scripts/security-review.test.mjs).
mkdir "$TMP/.githooks"
cp "$ROOT/.githooks/pre-push" "$TMP/.githooks/pre-push"
g "$TMP" add .githooks; g "$TMP" commit -q -m hooks
g "$TMP" config core.hooksPath .githooks
g "$TMP" checkout -q -b other; commit "$TMP" other; g "$TMP" checkout -q main
g "$TMP" worktree add -q -b wtb "$WT"
commit "$WT" wt
g "$TMP" worktree add -q -b oldb "$OLD" before-guard
commit "$OLD" old

SPACED="$BASE/sp ace"
g "$TMP" worktree add -q -b spb "$SPACED"
UNRELATED="$BASE/unrelated"
mkdir "$UNRELATED"; g "$UNRELATED" init -q

# Other clones of the same project (same origin) that lack the hook.
mkdir "$BARE_REPO"; g "$BARE_REPO" init -q; g "$BARE_REPO" remote add origin "$REMOTE"
# A clone whose hooks dir is named .githooks but isn't its own.
mkdir -p "$FAKE/elsewhere/.githooks"; g "$FAKE" init -q; g "$FAKE" remote add origin "$REMOTE"
printf '#!/bin/sh\nexit 0\n' > "$FAKE/elsewhere/.githooks/pre-push"; chmod +x "$FAKE/elsewhere/.githooks/pre-push"
g "$FAKE" config core.hooksPath "$FAKE/elsewhere/.githooks"

pass=0
fail=0
expect() {
  local name="$1" want="$2"
  if [ "$STATUS" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   - $name"
  else
    fail=$((fail + 1)); echo "FAIL - $name (got $STATUS, want $want) $ERR"
  fi
}

# Run a shell command as Claude would (CLAUDECODE=1) in <dir>.
# Result: "sent" if it exited 0, else "refused".
claude_push() {
  ERR="$(cd "$1" && CLAUDECODE=1 bash -o pipefail -c "$2" 2>&1)"
  if [ $? -eq 0 ]; then STATUS=sent; else STATUS=refused; fi
}
sent()    { claude_push "$2" "$3"; expect "$1" sent; }
refused() { claude_push "$2" "$3"; expect "$1" refused; }

# Run the Claude PreToolUse hook. Result: exit code.
claude_hook() {
  local payload
  payload="$(node -e 'process.stdout.write(JSON.stringify({tool_name:"Bash",cwd:process.argv[2],tool_input:{command:process.argv[1]}}))' "$1" "$2")"
  # As in real use: the project is the main repo; the command may run elsewhere.
  ERR="$(printf '%s' "$payload" | CLAUDE_PROJECT_DIR="$TMP" bash "$CLAUDE_HOOK" 2>&1 >/dev/null)"
  STATUS=$?
}
hook_allows() { claude_hook "$2" "${3:-$TMP}"; expect "$1" 0; }
hook_blocks() { claude_hook "$2" "${3:-$TMP}"; expect "$1" 2; }

echo "# git pre-push: nothing reviewed"
refused "push with no review"            "$TMP" "git push -q -u origin main"
case "$ERR" in *"code review"*) ;; *) fail=$((fail + 1)); echo "FAIL - refusal explains the review: $ERR";; esac
refused "wrapper + redirect + pipe"       "$TMP" "timeout 30 nice -n 5 git push -q origin main 2>&1 | tail -5"
refused "script fed to bash via heredoc"  "$TMP" "bash <<EOF
git push -q origin main
EOF"
refused "line continuation"               "$TMP" "git \\
push -q origin main"
ERR="$(cd "$TMP" && env -u CLAUDECODE git push -q origin main other 2>&1)"
STATUS=$([ $? -eq 0 ] && echo sent || echo refused)
expect "a person (not Claude) can still push" sent

echo "# git pre-push: main reviewed"
(cd "$TMP" && node "$MARK" >/dev/null)
sent    "push the reviewed branch"        "$TMP" "git push -q origin main 2>&1 | tail -5"
sent    "branch named by \$(...)"         "$TMP" "git push -q -u origin \$(git branch --show-current)"
sent    "push HEAD:ref"                   "$TMP" "git push -q origin HEAD:refs/heads/copy"
g "$TMP" checkout -q other; commit "$TMP" other2; g "$TMP" checkout -q main
refused "push another, unreviewed branch" "$TMP" "git push -q origin other"
refused "one of several unreviewed"       "$TMP" "git push -q origin main other"
refused "--all"                           "$TMP" "git push -q --all origin"
refused "push.default=matching"           "$TMP" "git -c push.default=matching push -q origin"
g "$TMP" tag v1 other
refused "tag on an unreviewed commit"     "$TMP" "git push -q origin v1"
sent    "deleting a remote branch"        "$TMP" "git push -q origin --delete copy"

echo "# git pre-push: worktrees have their own record"
refused "unreviewed worktree"             "$WT"  "git push -q -u origin wtb"
refused "cd then popd into unreviewed wt" "$TMP" "pushd $WT >/dev/null && git push -q origin wtb; s=\$?; popd >/dev/null; exit \$s"
(cd "$WT" && node "$MARK" >/dev/null)
sent    "reviewed worktree"               "$WT"  "git push -q -u origin wtb"
sent    "main's record is untouched"      "$TMP" "git push -q origin main"

echo "# git pre-push: a commit after the review"
commit "$TMP" two
refused "new unreviewed commit"           "$TMP" "git push -q origin main"

echo "# Claude hook: bypasses and setup"
hook_allows "non-push command"                "git status"
hook_allows "commit mentioning git push"      "git commit -m \"git push needs a review\""
hook_allows "push when the git hook is set up" "git push origin main 2>&1 | tail -5"
hook_blocks "--no-verify skips git hooks"     "git push --no-verify origin main"
hook_blocks "--no-verify inside bash -c"      "bash -c 'cd x && git push -u origin main --no-verify'"
hook_allows "commit message mentioning --no-verify" "git commit -m \"\$(cat <<'EOF'
git hands the hook every push, even with push.default set
the tripwire blocks --no-verify
EOF
)\""
hook_blocks "core.hooksPath override"         "git -c core.hooksPath=/dev/null push"
hook_blocks "changing core.hooksPath"         "git config core.hooksPath /tmp/x"
hook_allows "installing the hook (.githooks)" "git config core.hooksPath .githooks"
hook_allows "reading core.hooksPath"          "git config --get core.hooksPath"
hook_allows "listing config"                  "git config --list | grep core.hooksPath"
hook_allows "git stash push where hook missing" "git stash push -m wip" "$BARE_REPO"
hook_allows "push.default in a commit message" "git commit -m 'set push.default'" "$BARE_REPO"
hook_blocks "core.HOOKSPATH (case-insensitive)" "git -c core.HOOKSPATH=/dev/null push"
hook_blocks "hooksPath escaping .githooks"    "git -c core.hooksPath=.githooks/../nope push"
hook_blocks "a valid set doesn't hide a bad one" "git config core.hooksPath .githooks && git -c core.hooksPath=/dev/null push"
hook_blocks "unsetting core.hooksPath"        "git config --unset core.hooksPath"
hook_blocks "GIT_CONFIG_* env override"       "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git push"
hook_blocks "--no-verify abbreviated"         "git push --no-verif origin main"
hook_blocks "--no-verify after line continuation" "git \\
push --no-verify origin main"
hook_blocks "--no-verify hidden in an alias"  "git -c alias.p='push --no-verify' p origin main"
hook_blocks "unsetting CLAUDECODE"            "env -u CLAUDECODE git push origin main"
hook_blocks "overriding CLAUDECODE"           "CLAUDECODE=0 git push origin main"
hook_blocks "cd into a clone without the hook" "cd $BARE_REPO && git push"
hook_blocks "-C into a clone without the hook" "git -C $BARE_REPO push"
hook_blocks "branch from before the guard (no hook file)" "git push -u origin oldb" "$OLD"
hook_blocks "hooks dir that isn't the repo's own" "git push" "$FAKE"
hook_blocks "git by full path, no hook"       "/usr/bin/git push origin main" "$BARE_REPO"
hook_blocks "chained cd into a clone without the hook" "cd $BASE && cd no-hooks && git push"
hook_blocks "git config unset (new syntax)"   "git config unset core.hooksPath"
hook_blocks "--remove-section core"           "git config --remove-section core"
hook_allows "grep for a guarded word"         "grep -rn GIT_CONFIG_COUNT ."
hook_blocks "empty hooksPath (quoted)"        "git -c core.hooksPath=\"\" push origin main"
hook_blocks "empty hooksPath (bare =)"        "git -c core.hookspath= push origin main"
hook_blocks "--config-env hooksPath"          "E= git --config-env=core.hooksPath=E push origin main"
hook_blocks "cd to an unresolvable \$VAR"     "cd \"\$OTHER\" && git push"
hook_blocks "cd - before a push"              "cd - && git push"
hook_blocks "-c isn't mistaken for -C"        "git -c x=y status; cd old && git push" "$BASE"
hook_blocks "unset CLAUDECODE"                "unset CLAUDECODE; git push origin main"
hook_allows "CLAUDECODE only in a message"    "git commit -m \"skip CLAUDECODE docs\" && git push origin main"
hook_allows "hooksPath ./.githooks"           "git config core.hooksPath ./.githooks"
hook_allows "hooksPath .githooks/"            "git config core.hooksPath .githooks/"
hook_allows "push piped into grep -C 3"       "git push origin main 2>&1 | grep -C 3 error"
hook_allows "push in an unrelated repo"       "cd $UNRELATED && git push"
hook_allows "cd \"path with spaces\""         "cd \"$SPACED\" && git push"
hook_allows "cd -P dir"                       "cd -P $WT && git push"
hook_allows "CLAUDECODE= in a commit message" "git commit -m \"doc: hook needs CLAUDECODE=1\" && git push origin main"
hook_allows "grep GIT_CONFIG_COUNT="          "grep -rn GIT_CONFIG_COUNT= ."
hook_blocks "export CLAUDECODE=0"             "export CLAUDECODE=0; git push origin main"
hook_allows "commit message: push --no-verify" "git commit -m \"fix push --no-verify docs\""

echo "# installing the git hook (pnpm install → prepare)"
INSTALL="$ROOT/scripts/install-git-hooks.mjs"
g "$BARE_REPO" config core.hooksPath /my/own/hooks
(cd "$BARE_REPO" && node "$INSTALL" >/dev/null 2>&1)
STATUS="$(g "$BARE_REPO" config --get core.hooksPath)"; ERR=""
expect "keeps a developer's own hooks dir" "/my/own/hooks"
g "$BARE_REPO" config --unset core.hooksPath
(cd "$BARE_REPO" && node "$INSTALL" >/dev/null 2>&1)
STATUS="$(g "$BARE_REPO" config --get core.hooksPath)"
expect "sets .githooks when unset" ".githooks"
g "$BARE_REPO" config --unset core.hooksPath
g "$TMP" config core.hooksPath "$TMP/.githooks"
ERR="$(cd "$TMP" && node "$INSTALL" 2>&1)"; STATUS="${ERR:-quiet}"
expect "no warning for an absolute path to the repo's own .githooks" quiet
g "$TMP" config core.hooksPath .githooks
(cd "$BASE" && node "$INSTALL" >/dev/null 2>&1); STATUS=$?
expect "no-op outside a git repo (CI/Railway builds)" 0
(cd "$REMOTE" && node "$INSTALL" >/dev/null 2>&1); STATUS=$?
expect "no-op in a bare repo (no work tree)" 0
hook_blocks "push where the git hook isn't installed" "git push" "$BARE_REPO"

echo "# mark-reviewed"
echo dirty > "$TMP/one.txt"
ERR="$(cd "$TMP" && node "$MARK" 2>&1 >/dev/null)"
STATUS=$?
expect "refuses with uncommitted changes" 1
case "$ERR" in *uncommitted*) ;; *) fail=$((fail + 1)); echo "FAIL - refusal explains uncommitted changes: $ERR";; esac

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
