#!/usr/bin/env node
// PreToolUse hook (Bash): the tripwire in front of the git pre-commit hook
// (.githooks/pre-commit), which runs the security review on Claude's commits.
// It stops Claude from switching that review off by habit or by accident:
//   - `git commit --no-verify` / `-n` (skips git hooks)
//   - clearing CLAUDECODE for a commit (the git hook only checks Claude's commits)
//   - the same inside `bash -c` / `eval` / backticks, after `then` / `time` /
//     `sudo` and the like, and in inline aliases (`git -c alias.ci='commit -n' ci`)
// core.hooksPath changes are caught by require-review-before-push.sh.
//
// Unlike a regex over the command text, it reads words and quotes, so a commit
// message that mentions --no-verify or CLAUDECODE is fine.
//
// Threat model: catches forgetting and accidents. Deliberately getting around
// it is forbidden by CLAUDE.md rule 4, not something a parser can stop.
//
// Tests: pnpm test:security-review

import path from "node:path";
import { fileURLToPath } from "node:url";

const OPERATORS = new Set(["&&", "||", ";", "|", "&", "\n", "(", ")", "`"]);

/** Split a shell command into words and operators. Handles quotes and backslashes. */
export function tokenize(command) {
  const tokens = [];
  let word = "";
  let inWord = false;
  const push = () => {
    if (inWord) tokens.push(word);
    word = "";
    inWord = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      word += command.slice(i + 1, end === -1 ? undefined : end);
      inWord = true;
      i = end === -1 ? command.length : end;
    } else if (c === '"') {
      i++;
      while (i < command.length && command[i] !== '"') {
        if (command[i] === "\\" && i + 1 < command.length) i++;
        word += command[i++];
      }
      inWord = true;
    } else if (c === "\\" && i + 1 < command.length) {
      if (command[i + 1] !== "\n") word += command[i + 1];
      inWord = true;
      i++;
    } else if (c === " " || c === "\t") {
      push();
    } else if ((c === "&" || c === "|") && command[i + 1] === c) {
      push();
      tokens.push({ op: c + c });
      i++;
    } else if (OPERATORS.has(c)) {
      push();
      tokens.push({ op: c });
    } else {
      word += c;
      inWord = true;
    }
  }
  push();
  return tokens;
}

function segments(tokens) {
  const out = [[]];
  for (const t of tokens) {
    if (typeof t === "string") out[out.length - 1].push(t);
    else out.push([]);
  }
  return out.filter((s) => s.length > 0);
}

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
const GIT_OPTS_WITH_ARG = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);
const COMMIT_OPTS_WITH_ARG = new Set([
  "-m", "--message", "-F", "--file", "-C", "--reuse-message", "-c", "--reedit-message",
  "--author", "--date", "--fixup", "--squash", "-t", "--template", "--trailer", "--cleanup",
  "--pathspec-from-file",
]);
// Short options whose value is the rest of the word, or the next word.
const COMMIT_SHORT_WITH_ARG = new Set(["m", "F", "C", "c", "t"]);
// Short options with an optional value, attached only (-uno, -S<keyid>).
const COMMIT_SHORT_OPTIONAL_ARG = new Set(["u", "S"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
// Words that run the command after them (keywords, wrappers, grouping).
const PREFIXES = new Set([
  "then", "do", "else", "elif", "if", "while", "until", "!", "{", "}",
  "time", "nohup", "nice", "sudo", "command", "exec", "xargs", "builtin",
]);

const isCommand = (w) => {
  const base = path.basename(w);
  return base === "git" || SHELLS.has(base) || w === "eval" || w === "unset";
};

/** Does `git commit <args>` skip hooks? */
function skipsHooks(args) {
  for (let j = 0; j < args.length; j++) {
    const a = args[j];
    if (a === "--") return false;
    if (!a.startsWith("-") || a === "-") continue;
    if (a.startsWith("--")) {
      const name = a.split("=")[0];
      if (name.length > 6 && "--no-verify".startsWith(name)) return true; // git accepts unique prefixes
      if (COMMIT_OPTS_WITH_ARG.has(name) && !a.includes("=")) j++;
      continue;
    }
    for (let k = 1; k < a.length; k++) {
      if (a[k] === "n") return true;
      if (COMMIT_SHORT_WITH_ARG.has(a[k])) {
        if (k === a.length - 1) j++; // value is the next word
        break; // the rest of this word is the value
      }
      if (COMMIT_SHORT_OPTIONAL_ARG.has(a[k])) break; // the rest is its value
    }
  }
  return false;
}

/** @returns {string|null} why the command is blocked */
export function check(command) {
  if (!command.includes("commit")) return null;
  let claudeCodeCleared = false;

  for (let words of segments(tokenize(command))) {
    let envCleared = false;
    // Leading assignments and `env` / `command` / `exec` / `export` wrappers.
    for (;;) {
      const m = words[0]?.match(ASSIGNMENT);
      if (m) {
        if (m[1] === "CLAUDECODE" && m[2] !== "1") envCleared = true;
        words = words.slice(1);
      } else if (words[0] === "env") {
        words = words.slice(1);
        while (words[0]?.startsWith("-")) {
          const opt = words[0];
          if (opt === "-i" || opt === "--ignore-environment" || /^-[a-zA-Z]*i/.test(opt)) envCleared = true;
          if (opt === "-u" || opt === "--unset") {
            if (words[1] === "CLAUDECODE") envCleared = true;
            words = words.slice(1);
          } else if (opt === "-uCLAUDECODE" || opt === "--unset=CLAUDECODE") {
            envCleared = true;
          }
          words = words.slice(1);
        }
      } else if (PREFIXES.has(words[0])) {
        // Skip their own options and values (time -p, sudo -u root, nice -n 5,
        // xargs -0) up to the command they run.
        const next = words.findIndex(
          (w, k) => k > 0 && (isCommand(w) || ASSIGNMENT.test(w) || PREFIXES.has(w) || w === "env"),
        );
        words = next === -1 ? [] : words.slice(next);
      } else if (words[0] === "export") {
        for (const w of words.slice(1)) {
          const a = w.match(ASSIGNMENT);
          if (a && a[1] === "CLAUDECODE") claudeCodeCleared = a[2] !== "1";
        }
        words = [];
      } else {
        break;
      }
    }
    if (words.length === 0) continue;

    if (words[0] === "unset" && words.includes("CLAUDECODE")) {
      claudeCodeCleared = true;
      continue;
    }
    // A command string run by a shell or eval: check it too.
    if (SHELLS.has(path.basename(words[0]))) {
      // -c, or a cluster with c in it (-lc, -ec): the first non-option word is the command.
      const c = words.findIndex((w, k) => k > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(w));
      const script = c === -1 ? undefined : words.slice(c + 1).find((w) => !w.startsWith("-"));
      if (script) {
        const inner = check(script);
        if (inner) return inner;
      }
      continue;
    }
    if (words[0] === "eval") {
      const inner = check(words.slice(1).join(" "));
      if (inner) return inner;
      continue;
    }
    if (path.basename(words[0]) !== "git") continue;

    let i = 1;
    while (i < words.length && words[i].startsWith("-")) {
      // An alias defined inline: `git -c alias.ci='commit -n' ci`.
      const alias = words[i] === "-c" ? words[i + 1]?.match(/^alias\.[^=]+=(.*)$/is) : null;
      if (alias) {
        const value = alias[1].trim();
        const inner = check(value.startsWith("!") ? value.slice(1) : `git ${value}`);
        if (inner) return inner;
      }
      i += GIT_OPTS_WITH_ARG.has(words[i]) ? 2 : 1;
    }
    if (words[i] !== "commit") continue;

    if (skipsHooks(words.slice(i + 1))) {
      return "--no-verify skips the security review (.githooks/pre-commit). Fix what it found, or split the commit if it is too big.";
    }
    if (envCleared || claudeCodeCleared) {
      return "clearing CLAUDECODE on a commit would skip the security review (.githooks/pre-commit).";
    }
  }
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    let command = raw;
    try {
      command = JSON.parse(raw)?.tool_input?.command ?? "";
    } catch {
      // not JSON: check the raw text
    }
    const reason = check(String(command).replace(/\\\n/g, ""));
    if (reason) {
      process.stderr.write(`Commit guard: ${reason}\n`);
      process.exitCode = 2;
    }
  });
}
