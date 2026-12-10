// PreToolUse (Bash) guard: refuse `git push` unless every commit it sends was
// recorded as reviewed by `node scripts/mark-reviewed.mjs` (CLAUDE.md rule 3).
// Called by require-review-before-push.sh. Exit 0 = allow, 2 = block.
// When unsure (unknown repo, unresolvable ref, --all…), it blocks.
//
// Tests: bash .claude/hooks/require-review-before-push.test.sh

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const RECORD_FILE = "nudge-reviewed-head";

// ---------------------------------------------------------------- lexing

// Remove heredoc bodies: their lines are data (often commit messages), not commands.
function stripHeredocs(src) {
  return src.replace(
    /<<-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g,
    "<<HEREDOC$3",
  );
}

// Read a balanced `$( … )` starting after "$(" at i; returns [inner, nextIndex].
function readSubstitution(src, i) {
  let depth = 1;
  let quote = null;
  const start = i;
  for (; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === "\\") i++;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return [src.slice(start, i), i + 1];
  }
  return [src.slice(start), src.length];
}

// Split a shell command into simple commands (arrays of words). Quotes are
// honoured; `$(…)`/backtick contents are collected separately as nested scripts.
function lex(src) {
  const commands = [];
  const nested = [];
  let words = [];
  let word = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      word = (word ?? "") + (src[i + 1] ?? "");
      i++;
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      const stop = end === -1 ? src.length : end;
      word = (word ?? "") + src.slice(i + 1, stop);
      i = stop;
    } else if (c === '"') {
      word = word ?? "";
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === "\\") {
          word += src[i + 1] ?? "";
          i++;
        } else if (src[i] === "$" && src[i + 1] === "(") {
          const [inner, next] = readSubstitution(src, i + 2);
          nested.push(inner);
          word += "$(…)";
          i = next - 1;
        } else if (src[i] === "`") {
          const end = src.indexOf("`", i + 1);
          const stop = end === -1 ? src.length : end;
          nested.push(src.slice(i + 1, stop));
          i = stop;
        } else word += src[i];
      }
    } else if (c === "$" && src[i + 1] === "(") {
      const [inner, next] = readSubstitution(src, i + 2);
      nested.push(inner);
      word = (word ?? "") + "$(…)";
      i = next - 1;
    } else if (c === "`") {
      const end = src.indexOf("`", i + 1);
      const stop = end === -1 ? src.length : end;
      nested.push(src.slice(i + 1, stop));
      i = stop;
    } else if (";&|()\n".includes(c)) {
      endCommand();
    } else if (c === " " || c === "\t") {
      endWord();
    } else if (c === "#" && word === null) {
      while (i < src.length && src[i] !== "\n") i++;
      i--;
    } else {
      word = (word ?? "") + c;
    }
  }
  endCommand();
  return { commands, nested };
}

// ---------------------------------------------------------------- finding pushes

const WRAPPERS = new Set(["command", "builtin", "exec", "nohup", "time", "sudo", "nice", "xargs", "env"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const GIT_OPTS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);

const base = (w) => w.split("/").pop();

// Walk a script; call onPush({ cwd, globals, args }) for each git push.
function findPushes(src, cwd, onPush, depth = 0) {
  if (depth > 5) {
    onPush({ cwd, globals: [], args: [], unsure: "command nested too deeply to check" });
    return cwd;
  }
  const { commands, nested } = lex(stripHeredocs(src));
  for (const inner of nested) findPushes(inner, cwd, onPush, depth + 1);
  for (let words of commands) {
    // Leading `{`, `}`, `!`, and VAR=value assignments.
    while (words.length && (["{", "}", "!"].includes(words[0]) || /^[A-Za-z_]\w*=/.test(words[0]))) {
      words = words.slice(1);
    }
    // Wrappers (env, command, sudo…) and their options / assignments.
    while (words.length && WRAPPERS.has(base(words[0]))) {
      words = words.slice(1);
      while (words.length && (words[0].startsWith("-") || /^[A-Za-z_]\w*=/.test(words[0]))) {
        words = words.slice(1);
      }
    }
    if (!words.length) continue;
    const cmd = base(words[0]);

    if (cmd === "cd" || cmd === "pushd") {
      const target = words[1];
      if (!target || target === "~") cwd = homedir();
      else if (target.startsWith("~/")) cwd = join(homedir(), target.slice(2));
      else if (target !== "-") cwd = resolve(cwd, target);
      continue;
    }
    if (cmd === "eval") {
      findPushes(words.slice(1).join(" "), cwd, onPush, depth + 1);
      continue;
    }
    if (SHELLS.has(cmd)) {
      const flag = words.findIndex((w, i) => i > 0 && /^-[a-z]*c[a-z]*$/.test(w));
      if (flag !== -1 && words[flag + 1] !== undefined) {
        findPushes(words[flag + 1], cwd, onPush, depth + 1);
      }
      continue;
    }
    if (cmd !== "git") continue;

    const globals = [];
    let i = 1;
    while (i < words.length && words[i].startsWith("-")) {
      globals.push(words[i]);
      if (GIT_OPTS_WITH_VALUE.has(words[i])) globals.push(words[++i]);
      i++;
    }
    if (words[i] === "push") onPush({ cwd, globals, args: words.slice(i + 1) });
  }
  return cwd;
}

// ---------------------------------------------------------------- checking a push

const PUSH_OPTS_WITH_VALUE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const PUSHES_EVERYTHING = new Set(["--all", "--branches", "--mirror", "--tags"]);

function git(cwd, globals, args) {
  return execFileSync("git", [...globals, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

// Returns null when the push is fine, else the reason to block.
function checkPush({ cwd, globals, args, unsure }) {
  if (unsure) return unsure;
  if (globals.some((g) => g.includes("$"))) {
    return `can't tell which repository "${globals.join(" ")}" points to`;
  }
  const positional = [];
  let deleting = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-d" || a === "--delete") deleting = true;
    else if (PUSHES_EVERYTHING.has(a)) return `\`${a}\` can push unreviewed commits; push one reviewed branch at a time`;
    else if (PUSH_OPTS_WITH_VALUE.has(a)) i++;
    else if (!a.startsWith("-")) positional.push(a);
  }
  if (deleting) return null; // sends no commits

  const refspecs = positional.slice(1);
  const sources = refspecs.length
    ? refspecs.map((r) => r.replace(/^\+/, "").split(":")[0]).filter((s) => s !== "")
    : ["HEAD"];
  if (!sources.length) return null; // only `:ref` deletions

  let gitDir;
  try {
    gitDir = git(cwd, globals, ["rev-parse", "--absolute-git-dir"]);
  } catch {
    return `can't find the git repository for this push (from ${cwd})`;
  }
  let record = "";
  try {
    record = readFileSync(join(gitDir, RECORD_FILE), "utf8").trim();
  } catch {
    /* no review recorded */
  }
  for (const src of sources) {
    let sha;
    try {
      sha = git(cwd, globals, ["rev-parse", "--verify", "--quiet", `${src}^{commit}`]);
    } catch {
      return `can't resolve "${src}" to a commit`;
    }
    if (sha !== record) {
      return `${src === "HEAD" ? "commit" : `"${src}" at`} ${sha.slice(0, 7)} has not passed a fresh code review`;
    }
  }
  return null;
}

// ---------------------------------------------------------------- main

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return "couldn't read the hook input";
  }
  const command = input?.tool_input?.command;
  if (typeof command !== "string") return null;
  const startDir = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();

  const pushes = [];
  findPushes(command, startDir, (p) => pushes.push(p));
  for (const p of pushes) {
    const reason = checkPush(p);
    if (reason) return reason;
  }
  return null;
}

const reason = main();
if (reason) {
  process.stderr.write(
    `Push blocked: ${reason}.\n` +
      "Run /code-review on main...HEAD, fix what it finds, then run\n" +
      "  node scripts/mark-reviewed.mjs\n" +
      "and push again. A commit added after the review needs a new review.\n",
  );
  process.exit(2);
}
process.exit(0);
