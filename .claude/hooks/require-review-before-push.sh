#!/bin/bash
# PreToolUse hook (Bash): refuse `git push` unless every commit it sends
# passed a fresh-context code review (CLAUDE.md rule 3, "The builder doesn't
# grade"). The logic lives in require-review-before-push.mjs; this wrapper
# makes it fail closed: anything other than a clean "allow" blocks the push.
#
# Tests: bash .claude/hooks/require-review-before-push.test.sh

node "$(dirname "$0")/require-review-before-push.mjs"
STATUS=$?
if [ "$STATUS" -eq 0 ]; then
  exit 0
fi
if [ "$STATUS" -ne 2 ]; then
  echo "Push guard failed to run (exit $STATUS); blocking to be safe." >&2
fi
exit 2
