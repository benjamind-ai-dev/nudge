#!/bin/bash
# PreToolUse hook (Bash): the tripwire in front of the git pre-push hook
# (.githooks/pre-push), which does the real review check on the exact commits
# git sends. This hook stops Claude from switching that check off by habit or
# by accident:
#   - `--no-verify` on a push, or in a git alias (skips git hooks)
#   - setting/unsetting core.hooksPath to anything but .githooks, or
#     overriding git config through GIT_CONFIG_* variables
#   - clearing CLAUDECODE on a push (the git hook only checks Claude's pushes)
#   - pushing from a repo where the git hook isn't installed
#
# Threat model: it catches forgetting and accidents. It reads command text, so
# a deliberate effort to evade it would succeed; that is forbidden by
# CLAUDE.md rule 4 ("never route around"), not something a regex can stop.
#
# Tests: pnpm test:push-guard

INPUT="$(cat)"
read_field() {
  printf '%s' "$INPUT" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { const j = JSON.parse(s); const v = process.argv[1] === "cwd" ? j.cwd : j.tool_input?.command; process.stdout.write(typeof v === "string" ? v : ""); }
      catch { process.exit(1); }
    });' "$1" 2>/dev/null
}
COMMAND="$(read_field command)" || COMMAND="$INPUT"
CONTINUATION=$'\\\n'
COMMAND="${COMMAND//"$CONTINUATION"/}" # join `\`-newline continuations (quoted: literal match)
CWD="$(read_field cwd)"
[ -n "$CWD" ] || CWD="${CLAUDE_PROJECT_DIR:-.}"

block() {
  echo "Push guard: $1" >&2
  exit 2
}
has() { printf '%s' "$COMMAND" | grep -Eiq -- "$1"; }
matches() { printf '%s' "$COMMAND" | grep -Eio -- "$1"; }

SEG='[^;&|[:cntrl:]]*' # within one simple command
WS='[[:space:]]'
# `git` [global options [values]] `push` — git's push subcommand, not `stash push`.
GIT="(^|[^[:alnum:]_.-])([^[:space:]\"'=]*/)?git" # git, or git by full path
GIT_PUSH="${GIT}(${WS}+-{1,2}[[:alnum:]][^[:space:]]*(${WS}+[^-[:space:]][^[:space:]]*)?)*${WS}+push(${WS}|\$)"
GIT_CONFIG="${GIT}${SEG}(${WS}config${WS}|${WS}-c${WS})${SEG}"

# --- core.hooksPath must stay .githooks -------------------------------------
if has "${GIT_CONFIG}(--unset(-all)?|unset)${WS}+core\.hookspath" \
  || has "${GIT_CONFIG}--remove-section${WS}+core(${WS}|\$)" \
  || has "GIT_CONFIG_(PARAMETERS|COUNT|KEY_[0-9]+)="; then
  block "that would switch off the review check (.githooks/pre-push)."
fi
while IFS= read -r setting; do
  [ -z "$setting" ] && continue
  value="$(printf '%s' "$setting" | sed -E 's/^.*core\.hooks[pP][aA][tT][hH]//I; s/^[=[:space:]]+//; s/["'\'']//g')"
  # No value = a read (`git config --get core.hooksPath`): fine.
  if [ -n "$value" ] && [ "$value" != ".githooks" ] && [ "$value" != "${CLAUDE_PROJECT_DIR:-}/.githooks" ]; then
    block "setting core.hooksPath to \"$value\" would switch off the review check (.githooks/pre-push)."
  fi
done < <(matches "${GIT_CONFIG}core\.hookspath([=[:space:]]+[^[:space:];&|)]*)?")

# --- --no-verify skips git hooks ---------------------------------------------
if has "${GIT_PUSH}${SEG}--no-ver" || has "${GIT}${SEG}-c${WS}+[\"']?alias\.${SEG}--no-ver"; then
  block "--no-verify skips the review check (.githooks/pre-push). Get the commit reviewed instead."
fi

has "$GIT_PUSH" || exit 0

# --- the git hook only checks Claude's pushes ---------------------------------
if has "CLAUDECODE" || has "env${WS}+(-[[:alnum:]]*${WS}+)*-i(${WS}|\$)"; then
  block "clearing CLAUDECODE on a push would skip the review check (.githooks/pre-push)."
fi

# --- the git hook must be installed wherever the push runs --------------------
# Every directory the command may push from: the start dir, then each
# cd/pushd (resolved one after another) and each git -C target.
dirs=("$CWD")
here="$CWD"
while IFS= read -r step; do
  [ -z "$step" ] && continue
  verb="${step%%[[:space:]]*}"
  target="$(printf '%s' "$step" | sed -E 's/^(cd|pushd|-C)[[:space:]]+//; s/["'\'']//g')"
  case "$target" in
    /*) ;;
    "~"*) target="$HOME${target#\~}" ;;
    *) target="$here/$target" ;;
  esac
  dirs+=("$target")
  [ "$verb" = "-C" ] || here="$target"
done < <(matches "(^|[[:space:];&|(])(cd|pushd|-C)${WS}+[^[:space:];&|)]+" | sed -E 's/^[[:space:];&|(]+//')

# The hook must be the checkout's own .githooks/pre-push, present and
# executable. Branches cut before the guard existed have no such file, and
# git would then push without checking anything.
for dir in "${dirs[@]}"; do
  top="$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null)" || continue
  hook="$(git -C "$dir" rev-parse --path-format=absolute --git-path hooks/pre-push 2>/dev/null)"
  own="$top/.githooks/pre-push"
  if [ ! -x "$own" ]; then
    block "the review check (.githooks/pre-push) isn't in $top: this branch predates it. Merge main into the branch first, then push."
  fi
  if [ "$(cd "$(dirname "$hook")" 2>/dev/null && pwd -P)" != "$(cd "$top/.githooks" && pwd -P)" ]; then
    block "git in $top isn't using its own .githooks. Run \`pnpm install\` there (or: git config core.hooksPath .githooks) and push again."
  fi
done

exit 0
