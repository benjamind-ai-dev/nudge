#!/bin/bash
# PreToolUse(Bash) hook: security review of the changes a `git commit` will record.
#
# Replaces an "agent" hook whose reviewer could not run git (its Bash calls were
# denied), so it blocked every commit, and which also fired on unrelated commands.
# This script gathers the diff itself and asks `claude -p` (no tools) for a verdict.
#
# - Not a git commit            -> exit 0, no output (normal permission flow).
# - Review passes               -> exit 0, no output (never auto-"allow": ask rules still apply).
# - Issues found / review fails -> deny with the reason (fails closed, like the old hook).

set -uo pipefail

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-.}"
MAX_DIFF_BYTES=200000

deny() {
  node -e 'process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:process.argv[1]}}))' "$1"
  exit 0
}

input=$(cat)
cmd=$(printf '%s' "$input" | node -e '
  let s = "";
  process.stdin.on("data", (d) => (s += d)).on("end", () => {
    try { process.stdout.write(JSON.parse(s).tool_input?.command ?? ""); } catch {}
  });
')

# Only review commands that run `git commit` (also `git -C dir commit`, after && ; | etc.).
if ! printf '%s' "$cmd" | grep -Eq '(^|[;&|(]|then|do)[[:space:]]*git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+commit([[:space:]]|$)'; then
  exit 0
fi

cd "$PROJECT_DIR" || deny "SECURITY REVIEW: could not cd to $PROJECT_DIR"

# The hook runs before the command, so in `git add X && git commit` nothing is staged yet.
# Review every change to tracked files (staged + unstaged) plus untracked files.
diff=$(
  git diff HEAD --no-color 2>/dev/null
  git ls-files --others --exclude-standard -z 2>/dev/null |
    while IFS= read -r -d '' f; do git diff --no-color --no-index /dev/null "$f" 2>/dev/null; done
)

if [ -z "$diff" ]; then
  exit 0
fi

if [ "${#diff}" -gt "$MAX_DIFF_BYTES" ]; then
  diff="${diff:0:$MAX_DIFF_BYTES}
[... diff truncated at $MAX_DIFF_BYTES bytes ...]"
fi

prompt='You are a security reviewer. Below is the diff that is about to be committed. Check for:

1. Hardcoded secrets: API keys, tokens, passwords, connection strings in code (not .env)
2. PII exposure: logging of email addresses, names, phone numbers, or other PII; PII not anonymized before Claude API calls
3. Missing tenant isolation: any database query on tenant data without business_id / businessId in the WHERE clause
4. Injection risks: raw SQL without parameterization, unsanitized user input in queries
5. Auth bypass: endpoints missing auth guards, direct Clerk token access without middleware
6. Sensitive data in responses: tokens, internal IDs, or credentials leaked in API responses

Judge only the diff. Test files and fixtures with fake values are fine.
Reply with exactly one line of JSON and nothing else:
{"decision": "block", "reason": "SECURITY: <concise list of issues>"}
or
{"decision": "allow", "reason": "Security review passed"}

DIFF:
'

if ! command -v claude >/dev/null 2>&1; then
  deny "SECURITY REVIEW could not run: the claude CLI is not on PATH."
fi

out=$(printf '%s%s' "$prompt" "$diff" | claude -p --model sonnet --tools "" 2>&1)
status=$?
if [ $status -ne 0 ]; then
  deny "SECURITY REVIEW could not run (claude -p exited $status): ${out:0:500}"
fi

verdict=$(printf '%s' "$out" | node -e '
  let s = "";
  process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const m = s.match(/\{[^{}]*"decision"[^{}]*\}/);
    if (!m) { process.stdout.write("unparsed\t" + s.slice(0, 500)); return; }
    try {
      const j = JSON.parse(m[0]);
      process.stdout.write((j.decision === "allow" ? "allow" : "block") + "\t" + (j.reason ?? ""));
    } catch { process.stdout.write("unparsed\t" + s.slice(0, 500)); }
  });
')

case "${verdict%%$'\t'*}" in
  allow) exit 0 ;;
  block) deny "${verdict#*$'\t'}" ;;
  *) deny "SECURITY REVIEW gave no verdict: ${verdict#*$'\t'}" ;;
esac
