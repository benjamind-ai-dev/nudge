#!/bin/bash
# PreToolUse hook (Bash): the tripwire in front of the git pre-push hook
# (.githooks/pre-push), which does the real review check. This hook only stops
# Claude from switching that check off:
#   - `--no-verify` on a push (skips git hooks)
#   - changing core.hooksPath to anything but .githooks
#   - pushing from a repo where the git hook isn't installed
# It reads the command text only, so it can't be fooled into allowing an
# unreviewed commit: git itself checks what is sent.
#
# Tests: bash .claude/hooks/require-review-before-push.test.sh

INPUT="$(cat)"
read_field() {
  printf '%s' "$INPUT" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { const j = JSON.parse(s); const v = process.argv[1] === "cwd" ? j.cwd : j.tool_input?.command; process.stdout.write(typeof v === "string" ? v : ""); }
      catch { process.exit(1); }
    });' "$1" 2>/dev/null
}
COMMAND="$(read_field command)" || COMMAND="$INPUT"
CWD="$(read_field cwd)"
[ -n "$CWD" ] || CWD="${CLAUDE_PROJECT_DIR:-.}"

block() {
  echo "Push guard: $1" >&2
  exit 2
}
has() { printf '%s' "$COMMAND" | grep -Eq -- "$1"; }

WORD_START='(^|[^[:alnum:]_.-])'
WORD_END='([^[:alnum:]_-]|$)'

if has "(config|-c)[^;&|]*core\.hooks[Pp]ath" && ! has "core\.hooksPath[= ]+\.githooks$WORD_END"; then
  block "changing core.hooksPath would switch off the review check (.githooks/pre-push)."
fi

if has "${WORD_START}git${WORD_END}" && has "${WORD_START}push${WORD_END}"; then
  # Only when --no-verify is in the same command as `git … push`, so a commit
  # message that merely mentions it on another line isn't blocked.
  SEG='[^;&|[:cntrl:]]*'
  if has "${WORD_START}git[[:space:]](${SEG}[[:space:]])?push[[:space:]]${SEG}--no-verify"; then
    block "--no-verify skips the review check (.githooks/pre-push). Get the commit reviewed instead."
  fi
  HOOKS_PATH="$(git -C "$CWD" config --get core.hooksPath 2>/dev/null)"
  case "$HOOKS_PATH" in
    .githooks | */.githooks) ;;
    *) block "the review check isn't installed in this repo. Run \`pnpm install\` (or: git config core.hooksPath .githooks) and push again." ;;
  esac
fi

exit 0
