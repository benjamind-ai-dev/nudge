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

import { spawnSync } from "node:child_process";
import { accessSync, constants, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OPERATORS = new Set(["&&", "||", ";", "|", "&", "\n", "(", ")", "`"]);

/**
 * Split a shell command into words and operators. Handles quotes, backslashes,
 * `#` comments and heredocs (their bodies are text, not commands).
 */
export function tokenize(command) {
  const tokens = [];
  let word = "";
  let inWord = false;
  const heredocs = []; // pending delimiters: { word, stripTabs }
  const push = () => {
    if (inWord) tokens.push(word);
    word = "";
    inWord = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "\n" && heredocs.length) {
      // Skip each pending heredoc's body, up to its delimiter line.
      push();
      tokens.push({ op: "\n" });
      let pos = i + 1;
      for (const h of heredocs) {
        for (;;) {
          if (pos >= command.length) break;
          const end = command.indexOf("\n", pos);
          const line = command.slice(pos, end === -1 ? undefined : end);
          pos = end === -1 ? command.length : end + 1;
          if ((h.stripTabs ? line.replace(/^\t+/, "") : line) === h.word) break;
        }
      }
      heredocs.length = 0;
      i = pos - 1;
    } else if (c === "<" && command.startsWith("<<<", i)) {
      // A here-string: a redirection, not a heredoc.
      push();
      i += 2;
    } else if (c === "$" && command.startsWith("((", i + 1)) {
      // Arithmetic `$(( … ))`: `<<` in it is a shift, not a heredoc.
      const end = command.indexOf("))", i + 3);
      word += command.slice(i, end === -1 ? undefined : end + 2);
      inWord = true;
      i = end === -1 ? command.length : end + 1;
    } else if (c === "<" && command[i + 1] === "<") {
      // `<<WORD`, `<<-WORD`, `<<'WORD'`, `<<"WORD"`: a heredoc starts after this line.
      push();
      let j = i + 2;
      const stripTabs = command[j] === "-";
      if (stripTabs) j++;
      while (command[j] === " " || command[j] === "\t") j++;
      const m = command.slice(j).match(/^(?:'([^']*)'|"([^"]*)"|\\?([^\s;&|()<>]+))/);
      if (m) {
        heredocs.push({ word: m[1] ?? m[2] ?? m[3], stripTabs });
        j += m[0].length;
      }
      i = j - 1;
    } else if (c === "#" && !inWord) {
      // A comment runs to the end of the line.
      const end = command.indexOf("\n", i);
      i = (end === -1 ? command.length : end) - 1;
    } else if (c === "'") {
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

/** Simple commands (arrays of words), with "(" and ")" kept as markers for subshells. */
function segments(tokens) {
  const out = [[]];
  for (const t of tokens) {
    if (typeof t === "string") {
      out[out.length - 1].push(t);
    } else {
      if (t.op === "(" || t.op === ")") out.push(t.op);
      out.push([]);
    }
  }
  return out.filter((s) => typeof s === "string" || s.length > 0);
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
export function check(command, cwd = "/") {
  return analyze(command, cwd).reason;
}

/**
 * @returns {{ reason: string|null, dirs: string[] }} why the command is blocked,
 *   and the directories its `git commit`s run in
 */
export function analyze(command, startDir) {
  const dirs = [];
  const reason = walk(command, startDir, dirs);
  return { reason, dirs };
}

function walk(command, startDir, dirs, inheritedCleared = false) {
  if (!command.includes("commit")) return null;
  let claudeCodeCleared = inheritedCleared;
  let cwd = startDir;
  const cwdStack = []; // a `cd` inside ( … ) ends at the `)`

  for (let words of segments(tokenize(command))) {
    if (words === "(") {
      cwdStack.push(cwd);
      continue;
    }
    if (words === ")") {
      if (cwdStack.length) cwd = cwdStack.pop();
      continue;
    }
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
    if (words.length === 0) {
      // Only assignments (`CLAUDECODE=0;`): the variable is already exported,
      // so this changes it for every later command.
      if (envCleared) claudeCodeCleared = true;
      continue;
    }

    if (words[0] === "cd") {
      if (words[1] === "-") cwd = startDir; // OLDPWD unknown: assume the start
      else cwd = path.resolve(cwd, (words[1] ?? "~").replace(/^~(?=$|\/)/, homedir()));
      continue;
    }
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
        const inner = walk(script, cwd, dirs, claudeCodeCleared || envCleared);
        if (inner) return inner;
      }
      continue;
    }
    if (words[0] === "eval") {
      const inner = walk(words.slice(1).join(" "), cwd, dirs, claudeCodeCleared || envCleared);
      if (inner) return inner;
      continue;
    }
    if (path.basename(words[0]) !== "git") continue;

    let dir = cwd;
    let i = 1;
    while (i < words.length && words[i].startsWith("-")) {
      // An alias defined inline: `git -c alias.ci='commit -n' ci`.
      const alias = words[i] === "-c" ? words[i + 1]?.match(/^alias\.[^=]+=(.*)$/is) : null;
      if (alias) {
        const value = alias[1].trim();
        const inner = walk(value.startsWith("!") ? value.slice(1) : `git ${value}`, dir, dirs, claudeCodeCleared || envCleared);
        if (inner) return inner;
      }
      if (words[i] === "-C") dir = path.resolve(dir, words[i + 1] ?? ".");
      i += GIT_OPTS_WITH_ARG.has(words[i]) ? 2 : 1;
    }
    if (words[i] !== "commit") continue;
    dirs.push(dir);

    if (skipsHooks(words.slice(i + 1))) {
      return "--no-verify skips the security review (.githooks/pre-commit). Fix what it found, or split the commit if it is too big.";
    }
    if (envCleared || claudeCodeCleared) {
      return "clearing CLAUDECODE on a commit would skip the security review (.githooks/pre-commit).";
    }
  }
  return null;
}

function gitOut(dir, args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/**
 * Is the security review going to run for a commit in `dir`? Only checked for
 * this project's checkouts (same git common dir or same origin as projectDir).
 * @returns {string|null} why not
 */
export function hookProblem(dir, projectDir) {
  const top = gitOut(dir, ["rev-parse", "--show-toplevel"]);
  if (!top) return null; // not a repo: git itself will refuse
  const sameCommon =
    real(gitOut(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) ?? "a") ===
    real(gitOut(projectDir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) ?? "b");
  const origin = gitOut(dir, ["config", "--get", "remote.origin.url"]);
  const sameOrigin = origin !== null && origin === gitOut(projectDir, ["config", "--get", "remote.origin.url"]);
  if (!sameCommon && !sameOrigin) return null;

  const own = path.join(top, ".githooks", "pre-commit");
  try {
    accessSync(own, constants.X_OK);
  } catch {
    return `the security review (.githooks/pre-commit) isn't in ${top}: this branch predates it. Merge main into the branch first, then commit.`;
  }
  const used = gitOut(dir, ["rev-parse", "--path-format=absolute", "--git-path", "hooks/pre-commit"]);
  // Its own .githooks, or (core.hooksPath is shared by worktrees) the main
  // checkout's, when hooksPath was set as an absolute path there.
  const common = gitOut(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const allowed = [path.join(top, ".githooks"), ...(common ? [path.join(path.dirname(common), ".githooks")] : [])].map(real);
  if (!used || !allowed.includes(real(path.dirname(used)))) {
    return `git in ${top} isn't using its own .githooks, so the security review wouldn't run. Run \`pnpm install\` there (or: git config core.hooksPath .githooks) and commit again.`;
  }
  return null;
}

if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(path.resolve(process.argv[1]))) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    let command = raw;
    let cwd = "";
    try {
      const input = JSON.parse(raw);
      command = input?.tool_input?.command ?? "";
      cwd = typeof input?.cwd === "string" ? input.cwd : "";
    } catch {
      // not JSON: check the raw text
    }
    let reason = null;
    try {
      const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
      const found = analyze(String(command).replace(/\\\n/g, ""), cwd || projectDir);
      reason = found.reason;
      for (const dir of found.dirs) {
        reason ??= hookProblem(dir, projectDir);
      }
    } catch (e) {
      // Only exit 2 blocks: a crash must not let a commit through unchecked.
      if (String(command).includes("commit")) reason = `the commit guard crashed (${e.message}); not letting the commit run.`;
    }
    if (reason) {
      process.stderr.write(`Commit guard: ${reason}\n`);
      process.exitCode = 2;
    }
  });
}
