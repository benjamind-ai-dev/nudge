import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Guards the redesign rules (RD-01b, D10): light only, no bold, no shadows,
// tokens instead of raw palette colors in the shared components every new page
// is built from. Old pages that RD-08 deletes are not checked by rule 2.

const SRC = path.resolve(__dirname, "../..");
// Everything Tailwind scans in this app: the tracked files (it skips gitignored ones).
const WEB_ROOT = path.resolve(SRC, "..");

const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf)$/i;

function trackedFiles(dir: string): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: dir,
    encoding: "utf8",
  })
    .split("\n")
    .filter((name) => name !== "" && !BINARY.test(name))
    .map((name) => path.join(dir, name))
    // A tracked file deleted on disk but not yet staged is still listed by git.
    .filter((file) => existsSync(file));
}

// Source files only (tests and docs excluded) for the shared-component rules.
function listFiles(dir: string): string[] {
  return trackedFiles(dir).filter(
    (file) => /\.(tsx?|jsx?|html|css)$/.test(file) && !/\.test\.tsx?$/.test(file),
  );
}

const SHARED_FILES = [
  ...listFiles(path.join(SRC, "components/ui")),
  ...listFiles(path.join(SRC, "components/common")),
  path.join(SRC, "components/settings/sync-data-card.tsx"),
];

// RD-17 part 2: what a new customer sees between sign-up and the app.
const ONBOARDING_FILES = [
  "pages/onboarding/onboarding.page.tsx",
  "pages/onboarding-billing/onboarding-billing.page.tsx",
  "pages/onboarding-complete/onboarding-complete.page.tsx",
  "components/plan-card.tsx",
  "components/provider-card.tsx",
  "components/protected-route.tsx",
  "components/billing-gate.tsx",
  "components/billing-paywall-gate.tsx",
  "components/onboarding-gate.tsx",
  "components/connection-gate.tsx",
  // shown on those pages
  "components/onboarding-brand-panel.tsx",
  "components/logo.tsx",
  "components/back-to-marketing-link.tsx",
].map((file) => path.join(SRC, file));

// RD-03: the new Home page and its sections.
const HOME_FILES = [
  "pages/home/home.page.tsx",
  "components/common/section.tsx",
  ...listFiles(path.join(SRC, "components/home")).map((file) => path.relative(SRC, file)),
].map((file) => path.join(SRC, file));

const RAW_PALETTE =
  /\b(?:bg|text|border(?:-[xytrbl])?|ring|fill|stroke|from|via|to|outline|decoration|divide|caret|accent|placeholder|shadow)-(?:(?:black|white|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b|\[(?:#|rgb|hsl|oklch))/;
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
    // Every file Tailwind may scan (tests, docs, JSON too), except this guard itself.
    const files = trackedFiles(WEB_ROOT).filter((file) => file !== __filename);
    expect(offenders(files, /\bdark:/)).toEqual([]);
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

  it("onboarding pages and gates use no shadows, no bold, only tokens (RD-17)", () => {
    expect(offenders(ONBOARDING_FILES, SHADOW)).toEqual([]);
    expect(offenders(ONBOARDING_FILES, BOLD)).toEqual([]);
    expect(offenders(ONBOARDING_FILES, RAW_PALETTE)).toEqual([]);
  });

  it("Home uses no shadows, no bold, only tokens (RD-03)", () => {
    expect(HOME_FILES.length).toBeGreaterThan(3);
    expect(offenders(HOME_FILES, SHADOW)).toEqual([]);
    expect(offenders(HOME_FILES, BOLD)).toEqual([]);
    expect(offenders(HOME_FILES, RAW_PALETTE)).toEqual([]);
  });

  it("fields sit on the white field token", () => {
    for (const name of ["input.tsx", "textarea.tsx", "select.tsx", "native-select.tsx"]) {
      const source = readFileSync(path.join(SRC, "components/ui", name), "utf8");
      expect(source, name).toContain("bg-field");
    }
  });
});
