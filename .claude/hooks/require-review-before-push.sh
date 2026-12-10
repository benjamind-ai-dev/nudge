#!/bin/bash
# PreToolUse hook (Bash): refuse `git push` unless the commit being pushed
# (HEAD) passed a fresh-context code review — CLAUDE.md rule 3, "The builder
# doesn't grade". The record is written by `node scripts/mark-reviewed.mjs`
# after the review. Exit 2 blocks the tool call and shows stderr to Claude.
#
# Tests: bash .claude/hooks/require-review-before-push.test.sh

set -uo pipefail

INPUT="$(cat)"
COMMAND="$(printf '%s' "$INPUT" | jq -r '.tool_input.command // empty')"

# Only a real `git push` (incl. `git -C <dir> push …`). Drop quoted text
# first so a commit message or echo that mentions "git push" doesn't count,
# then require `git` at the start of a command (line start, or after ; & |).
# Everything else passes.
IS_PUSH="$(printf '%s' "$COMMAND" | perl -0777 -ne '
  s/"(?:[^"\\]|\\.)*"//gs;
  s/'"'"'[^'"'"']*'"'"'//gs;
  print "yes" if /(?:\A|[;&|\n])\s*git(?:\s+-C\s+\S+)?\s+push\b/;
')"
if [ "$IS_PUSH" != "yes" ]; then
  exit 0
fi

REPO="${CLAUDE_PROJECT_DIR:-.}"
HEAD="$(git -C "$REPO" rev-parse HEAD 2>/dev/null || true)"
GIT_DIR="$(git -C "$REPO" rev-parse --absolute-git-dir 2>/dev/null || true)"
RECORD=""
if [ -n "$GIT_DIR" ] && [ -f "$GIT_DIR/nudge-reviewed-head" ]; then
  RECORD="$(tr -d '[:space:]' < "$GIT_DIR/nudge-reviewed-head")"
fi

if [ -z "$HEAD" ] || [ "$HEAD" != "$RECORD" ]; then
  {
    echo "Push blocked: commit ${HEAD:0:7} has not passed a fresh code review."
    echo "Run /code-review on main...HEAD, fix what it finds, then run"
    echo "  node scripts/mark-reviewed.mjs"
    echo "and push again. A commit added after the review needs a new review."
  } >&2
  exit 2
fi

exit 0
