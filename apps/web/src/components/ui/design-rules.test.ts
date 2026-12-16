import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Guards the redesign rules (RD-01b, D10): light only, no bold, no shadows,
// tokens instead of raw palette colors in the shared components every new page
// is built from. Old pages that RD-08 deletes are not checked by rule 2.

const SRC = path.resolve(__dirname, "../..");
// Everything Tailwind scans in this app: the tracked files (it skips gitignored ones).
const WEB_ROOT = path.resolve(SRC, "..");

function listFiles(dir: string): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: dir,
    encoding: "utf8",
  })
    .split("\n")
    .filter((name) => /\.(tsx?|jsx?|html|css)$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => path.join(dir, name));
}

const SHARED_FILES = [
  ...listFiles(path.join(SRC, "components/ui")),
  ...listFiles(path.join(SRC, "components/common")),
  path.join(SRC, "components/settings/sync-data-card.tsx"),
];

const RAW_PALETTE =
  /\b(?:bg|text|border|ring|fill|stroke|from|to|outline|decoration)-(?:(?:black|white|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b|\[(?:#|rgb|hsl|oklch))/;
const SHADOW = /(?<![\w-])(?:drop-)?shadow(?:-(?!none\b)[\w[]|(?![\w-]))/;
const BOLD = /\bfont-(?:semibold|bold|extrabold|black|\[[6-9]00\])|font-weight:\s*(?:[6-9]00|bold)|<(?:b|strong)\b/;

function offenders(files: string[], pattern: RegExp): string[] {
  return files.flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, i) =>
        pattern.test(line) ? [`${path.relative(SRC, file)}:${i + 1}`] : [],
      ),
  );
}

describe("design rules", () => {
  it("has no dark-mode classes anywhere (D10)", () => {
    expect(offenders(listFiles(WEB_ROOT), /\bdark:/)).toEqual([]);
  });

  it("index.css declares no dark variant or .dark theme", () => {
    const css = readFileSync(path.join(SRC, "index.css"), "utf8");
    expect(css).not.toMatch(/@custom-variant\s+dark/);
    expect(css).not.toMatch(/\.dark\b/);
  });

  it("shared components use no shadows", () => {
    expect(offenders(SHARED_FILES, SHADOW)).toEqual([]);
  });

  it("shared components use no bold", () => {
    expect(offenders(SHARED_FILES, BOLD)).toEqual([]);
  });

  it("shared components use tokens, not raw palette colors", () => {
    expect(offenders(SHARED_FILES, RAW_PALETTE)).toEqual([]);
  });

  it("fields sit on the white field token", () => {
    for (const name of ["input.tsx", "textarea.tsx", "select.tsx"]) {
      const source = readFileSync(path.join(SRC, "components/ui", name), "utf8");
      expect(source, name).toContain("bg-field");
    }
  });
});
