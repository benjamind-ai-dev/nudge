import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Guards the redesign rules (RD-01b, D10): light only, no bold, no shadows,
// tokens instead of raw palette colors in the shared components every new page
// is built from. Old pages that RD-08 deletes are not checked by rule 2.

const SRC = path.resolve(__dirname, "../..");

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return listFiles(full);
    return /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

const SHARED_FILES = [
  ...listFiles(path.join(SRC, "components/ui")),
  ...listFiles(path.join(SRC, "components/common")),
  path.join(SRC, "components/settings/sync-data-card.tsx"),
];

const RAW_PALETTE =
  /\b(?:bg|text|border|ring|fill|stroke|from|to)-(?:black|white|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b(?:-\d{2,3})?/;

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
    expect(offenders(listFiles(SRC), /\bdark:/)).toEqual([]);
  });

  it("index.css declares no dark variant or .dark theme", () => {
    const css = readFileSync(path.join(SRC, "index.css"), "utf8");
    expect(css).not.toMatch(/@custom-variant\s+dark/);
    expect(css).not.toMatch(/\.dark\b/);
  });

  it("shared components use no shadows", () => {
    expect(offenders(SHARED_FILES, /(?<![\w-])shadow(?:-(?:xs|sm|md|lg|xl|2xl))?(?![\w-])/)).toEqual([]);
  });

  it("shared components use no bold", () => {
    expect(offenders(SHARED_FILES, /\bfont-(?:semibold|bold|extrabold|black)\b/)).toEqual([]);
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
