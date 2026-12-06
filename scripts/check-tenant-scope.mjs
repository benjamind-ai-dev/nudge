#!/usr/bin/env node
// Tenant isolation check (forbidden.rule.md: "Database queries without business_id scoping").
//
// Finds every Prisma read/update/delete on a tenant model (any model with a `businessId`
// column in schema.prisma) and fails if its `where` does not mention `businessId`
// (or a `business` relation filter).
//
// A query that is legitimately cross-tenant (cleanup jobs, webhook lookups by an external
// id, ...) is allowed with a comment on the line above that gives the reason:
//     // tenant-scope: resolves the business from the Stripe customer id
//
// Existing unscoped calls are grandfathered per file in scripts/tenant-scope-baseline.json.
// A file's count may only go down. `--update` rewrites the baseline but refuses to grow it.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ts = createRequire(path.join(root, "apps/api/package.json"))("typescript");
const baselinePath = path.join(root, "scripts/tenant-scope-baseline.json");
const SCAN = ["apps/api/src", "apps/worker/src"];
const METHODS = new Set([
  "findFirst", "findFirstOrThrow", "findMany", "findUnique", "findUniqueOrThrow",
  "update", "updateMany", "upsert", "delete", "deleteMany", "count", "aggregate", "groupBy",
]);

// Tenant models = models that carry a businessId column.
const schema = readFileSync(path.join(root, "packages/database/prisma/schema.prisma"), "utf8");
const tenantModels = new Set();
for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
  if (/^\s+businessId\s/m.test(m[2])) tenantModels.add(m[1][0].toLowerCase() + m[1].slice(1));
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.ts$/.test(name) && !/\.(spec|test)\.ts$/.test(name)) yield p;
  }
}

function whereText(call, sf) {
  const arg = call.arguments[0];
  if (!arg) return "";
  if (!ts.isObjectLiteralExpression(arg)) return null; // can't see inside a variable
  const where = arg.properties.find(
    (p) => p.name && p.name.getText(sf) === "where",
  );
  if (!where) return "";
  // shorthand `{ where }` -> unknown contents
  if (ts.isShorthandPropertyAssignment(where)) return null;
  return where.initializer.getText(sf);
}

function hasReasonComment(node, sf) {
  // walk up to the enclosing statement, then look at the comment lines just above it
  let stmt = node;
  while (stmt.parent && !ts.isStatement(stmt)) stmt = stmt.parent;
  const lines = sf.text.split("\n");
  let line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line - 1;
  while (line >= 0 && /^\s*\/\//.test(lines[line])) {
    if (/tenant-scope:\s*\S/.test(lines[line])) return true;
    line--;
  }
  return false;
}

const findings = {};
for (const dir of SCAN) {
  for (const file of walk(path.join(root, dir))) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const rel = path.relative(root, file).split(path.sep).join("/");
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isPropertyAccessExpression(node.expression.expression)
      ) {
        const method = node.expression.name.text;
        const model = node.expression.expression.name.text;
        if (METHODS.has(method) && tenantModels.has(model)) {
          const where = whereText(node, sf);
          const scoped = where !== null && /\bbusinessId\b|\bbusiness\s*:/.test(where);
          if (!scoped && !hasReasonComment(node, sf)) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            (findings[rel] ??= []).push(
              `${rel}:${line + 1}  ${model}.${method}(${where === null ? "where not inspectable" : "no businessId in where"})`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
}

const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : {};
const regressions = [];
for (const [file, list] of Object.entries(findings)) {
  if (list.length > (baseline[file] ?? 0)) regressions.push(...list);
}

const init = process.argv.includes("--init");
if (regressions.length && !init) {
  console.error(
    "Tenant scope check FAILED. New Prisma queries on tenant data without businessId:\n  " +
      regressions.join("\n  ") +
      "\n\nAdd businessId to the where clause. If the query is legitimately cross-tenant," +
      "\nput `// tenant-scope: <reason>` on the line above it.",
  );
  process.exit(1);
}

if (init || process.argv.includes("--update")) {
  const next = Object.fromEntries(
    Object.keys(findings).sort().map((f) => [f, findings[f].length]),
  );
  writeFileSync(baselinePath, JSON.stringify(next, null, 2) + "\n");
  console.log(`Tenant scope baseline written: ${Object.values(next).reduce((a, b) => a + b, 0)} grandfathered calls.`);
} else {
  const total = Object.values(findings).reduce((a, l) => a + l.length, 0);
  console.log(`Tenant scope OK (${tenantModels.size} tenant models, ${total} grandfathered calls).`);
}
