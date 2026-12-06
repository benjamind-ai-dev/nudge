// Guardrails: the rules in .claude/rules/*.rule.md turned into lint errors, so they
// fail on their own instead of relying on an agent (or a human) remembering them.
//
// Existing violations live in guardrail-baseline.json and are downgraded to warnings.
// The baseline may only shrink: regenerate with `pnpm guardrails:baseline`, which refuses
// to add new entries. New code that breaks a rule fails `pnpm lint` and CI.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

const SPEC = ["**/*.spec.ts", "**/*.test.ts", "**/*.test.tsx"];
const DOMAIN = ["**/modules/*/domain/**/*.ts"];
const APPLICATION = ["**/modules/*/application/**/*.ts"];
const CONFIG_FILES = ["**/config/**", "**/main.ts", "**/main.worker.ts"];

// ---------- no-restricted-imports ----------

const forbiddenBackendLibs = [
  ...["class-validator", "class-transformer"].map((name) => ({
    name,
    message: "Use Zod for all validation (forbidden.rule.md).",
  })),
  ...["passport", "@nestjs/passport"].map((name) => ({
    name,
    message: "Use Clerk for auth (forbidden.rule.md).",
  })),
  {
    name: "@nestjs/schedule",
    message: "Use BullMQ for recurring work (forbidden.rule.md).",
  },
  ...["typeorm", "@nestjs/typeorm", "sequelize", "sequelize-typescript"].map(
    (name) => ({ name, message: "Prisma is the only ORM (forbidden.rule.md)." }),
  ),
];

const deepRelative = {
  // modules/<m>/<layer>/file.ts -> ../../../common is the standard reach, so 4+ is the line.
  regex: "^(\\.\\./){4,}",
  message:
    "No relative imports more than 3 levels up (forbidden.rule.md). Restructure or use a path alias.",
};

const crossApp = {
  regex: "(^@nudge/(api|worker|web)(/|$))|(/apps/(api|worker|web)/)",
  message: "Never import between apps (CLAUDE.md > Architecture Rules).",
};

const domainPure = [
  {
    regex:
      "^(@nestjs/|@prisma/|@nudge/database|@anthropic-ai/|ioredis$|bullmq$|stripe$|resend$|twilio$|xero-node$|intuit-oauth$|@clerk/)",
    message:
      "domain/ is pure TypeScript: no framework, ORM or vendor SDK imports (backend.nestjs.rule.md > Onion). Put the adapter in infrastructure/ behind a domain interface.",
  },
  {
    regex: "(^|/)(application|infrastructure|dto)(/|$)",
    message:
      "domain/ is the core of the onion: it must not import application/, infrastructure/ or dto/.",
  },
];

const applicationLayer = [
  {
    regex: "^(@prisma/|@nudge/database)",
    message:
      "application/ must not touch Prisma. Depend on a repository interface from domain/ (backend.nestjs.rule.md > Onion).",
  },
  {
    regex: "(^|/)infrastructure(/|$)",
    message:
      "application/ depends on domain interfaces, never on infrastructure/ directly. Inject the interface by its Symbol token.",
  },
  {
    regex: "common/database/database\\.module$",
    importNames: ["PRISMA_CLIENT"],
    message:
      "Injecting PRISMA_CLIENT outside infrastructure/ or common/ is forbidden. Use a repository interface.",
  },
];

const backendImports = (layerPatterns = []) => ({
  paths: forbiddenBackendLibs,
  patterns: [deepRelative, crossApp, ...layerPatterns],
});

const webImports = {
  paths: [
    {
      name: "axios",
      message:
        "Use the configured Axios client from api/client.ts (apiClient / http), never axios directly (forbidden.rule.md).",
    },
  ],
  patterns: [deepRelative, crossApp],
};
// Server state goes page -> view model -> queries/ hook -> api/ function. Outside
// queries/ (and api/, main.tsx, tests) TanStack and api/*.api values are off limits;
// importing their types is fine.
const webOutsideQueriesImports = {
  paths: webImports.paths,
  patterns: [
    deepRelative,
    crossApp,
    {
      group: ["@tanstack/react-query"],
      allowTypeImports: true,
      message:
        "useQuery/useMutation/useQueryClient live only in src/queries/. Add or reuse a query hook there and call it from the view model (frontend.react.rule.md).",
    },
    {
      regex: "(^|/)api/[^/]+\\.api$",
      allowTypeImports: true,
      message:
        "Call api/*.api.ts functions only from a src/queries/ hook; the view model uses the hook. Type imports are fine (frontend.react.rule.md).",
    },
  ],
};
const WEB_QUERY_LAYER = ["**/src/queries/**", "**/src/api/**", "**/src/main.tsx"];

// api/client.ts owns the one configured Axios instance (and its test mocks Axios).
const webClientImports = { paths: [], patterns: [deepRelative, crossApp] };
const WEB_API_CLIENT = ["**/src/api/client.ts", "**/src/api/client.test.ts"];

// ---------- no-restricted-syntax ----------

const noDefaultExport = {
  selector: "ExportDefaultDeclaration",
  message: "No default exports. Use named exports (forbidden.rule.md).",
};
const noProcessEnv = {
  selector: "MemberExpression[object.name='process'][property.name='env']",
  message:
    "No process.env in services. Read config through the typed Zod-validated config module (forbidden.rule.md).",
};
const noHttpExceptionInDomain = {
  selector: "NewExpression[callee.name=/Exception$/]",
  message:
    "domain/ throws plain Error subclasses, never HttpException. Map to HTTP in the controller/filter.",
};
const noReactUseContext = {
  selector:
    "MemberExpression[object.name='React'][property.name='useContext'], ImportSpecifier[imported.name='useContext']",
  message: "Use Zustand for state, not React context (forbidden.rule.md).",
};
const noLocalStorage = {
  selector: "MemberExpression[property.name='localStorage']",
  message: "No localStorage. Use Zustand or TanStack Query (forbidden.rule.md).",
};
const NO_FETCH_MESSAGE =
  "No raw fetch in the web app. Call an api/*.api.ts function, which uses the Axios client in api/client.ts (forbidden.rule.md).";
const noWindowFetch = {
  selector: "MemberExpression[object.name=/^(window|globalThis|self)$/][property.name='fetch']",
  message: NO_FETCH_MESSAGE,
};
// A queryFn must forward TanStack's `signal` (abort on unmount / key change).
// Flags: a function that never passes a `{ signal }` object on (also inside
// `cond ? fn : skipToken`), and a bare function reference, which would receive
// the whole query context. `skipToken` itself is allowed.
const QUERY_FN_NO_SIGNAL =
  ":function:not(:has(ObjectExpression Property[key.name='signal']))";
const noQueryFnWithoutSignal = {
  selector: [
    `Property[key.name='queryFn'] > ${QUERY_FN_NO_SIGNAL}`,
    `Property[key.name='queryFn'] > ConditionalExpression > ${QUERY_FN_NO_SIGNAL}`,
    "Property[key.name='queryFn'][value.type='Identifier'][value.name!='skipToken']",
    "Property[key.name='queryFn'][value.type='MemberExpression']",
  ].join(", "),
  message:
    "queryFn must forward TanStack's abort signal: `queryFn: ({ signal }) => getX(..., { signal })` (frontend.react.rule.md).",
};
const webSyntax = [noDefaultExport, noReactUseContext, noLocalStorage, noWindowFetch];

// ---------- layers -> rule sets ----------
// Flat config does not merge options of the same rule across objects (the later one
// wins), so each layer carries its full option set. `layerOf` must mirror the order.

const backendLayers = [
  {
    name: "all",
    files: ["**/*.ts"],
    rules: {
      "no-console": ["error"],
      "no-restricted-imports": ["error", backendImports()],
      "no-restricted-syntax": ["error", noDefaultExport],
    },
  },
  {
    name: "non-config",
    files: ["**/*.ts"],
    ignores: [...CONFIG_FILES, ...SPEC],
    rules: {
      "no-restricted-syntax": ["error", noDefaultExport, noProcessEnv],
    },
  },
  {
    name: "application",
    files: APPLICATION,
    ignores: SPEC,
    rules: {
      "no-restricted-imports": ["error", backendImports(applicationLayer)],
    },
  },
  {
    name: "domain",
    files: DOMAIN,
    ignores: SPEC,
    rules: {
      "no-restricted-imports": ["error", backendImports(domainPure)],
      "no-restricted-syntax": [
        "error",
        noDefaultExport,
        noProcessEnv,
        noHttpExceptionInDomain,
      ],
    },
  },
];

const webLayers = [
  {
    name: "all",
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-console": ["error"],
      "no-restricted-imports": ["error", webImports],
      "no-restricted-syntax": ["error", ...webSyntax],
      "no-restricted-globals": [
        "error",
        { name: "localStorage", message: noLocalStorage.message },
        { name: "fetch", message: NO_FETCH_MESSAGE },
      ],
    },
  },
  {
    name: "outside-queries",
    files: ["**/*.{ts,tsx}"],
    ignores: [...WEB_QUERY_LAYER, ...SPEC],
    rules: {
      "no-restricted-imports": ["error", webOutsideQueriesImports],
    },
  },
  {
    name: "queries",
    files: ["**/src/queries/**/*.{ts,tsx}"],
    ignores: SPEC,
    rules: {
      "no-restricted-syntax": ["error", ...webSyntax, noQueryFnWithoutSignal],
    },
  },
  {
    name: "api-client",
    files: WEB_API_CLIENT,
    rules: {
      "no-restricted-imports": ["error", webClientImports],
    },
  },
];

// Resolve the effective rule set for one file, mirroring flat-config precedence.
function effectiveRules(layers, relFile) {
  const isSpec = /\.(spec|test)\.tsx?$/.test(relFile);
  const isConfig = /(^|\/)config\/|(^|\/)main(\.worker)?\.ts$/.test(relFile);
  const out = {};
  for (const layer of layers) {
    if (layer.name === "non-config" && (isConfig || isSpec)) continue;
    if (layer.name === "application" && (!/\/modules\/[^/]+\/application\//.test(relFile) || isSpec)) continue;
    if (layer.name === "domain" && (!/\/modules\/[^/]+\/domain\//.test(relFile) || isSpec)) continue;
    if (layer.name === "outside-queries" && (isSpec || /(^|\/)src\/(queries|api)\/|(^|\/)src\/main\.tsx$/.test(relFile))) continue;
    if (layer.name === "queries" && (isSpec || !/(^|\/)src\/queries\//.test(relFile))) continue;
    if (layer.name === "api-client" && !/(^|\/)src\/api\/client(\.test)?\.ts$/.test(relFile)) continue;
    Object.assign(out, layer.rules);
  }
  return out;
}

// ---------- baseline (ratchet) ----------

function loadBaseline() {
  if (process.env.GUARDRAILS_NO_BASELINE === "1") return {};
  try {
    return JSON.parse(readFileSync(path.join(here, "guardrail-baseline.json"), "utf8"));
  } catch {
    return {};
  }
}

// Baseline entries are repo-relative ("apps/api/src/..."); flat-config globs are
// relative to the app's eslint.config.mjs, which is the cwd when `eslint src/` runs.
function baselineOverrides(layers) {
  const baseline = loadBaseline();
  const appPrefix = path.relative(repoRoot, process.cwd()).split(path.sep).join("/") + "/";
  const overrides = [];
  for (const [repoFile, ruleIds] of Object.entries(baseline)) {
    if (!repoFile.startsWith(appPrefix)) continue;
    const relFile = repoFile.slice(appPrefix.length);
    const rules = effectiveRules(layers, "/" + relFile);
    const downgraded = {};
    for (const ruleId of ruleIds) {
      if (rules[ruleId]) downgraded[ruleId] = ["warn", ...rules[ruleId].slice(1)];
    }
    if (Object.keys(downgraded).length) {
      overrides.push({ files: [relFile], rules: downgraded });
    }
  }
  return overrides;
}

const toConfig = (layers) => [
  ...layers.map(({ files, ignores, rules }) => ({
    files,
    ...(ignores ? { ignores } : {}),
    rules,
  })),
  ...baselineOverrides(layers),
];

export const GUARDRAIL_RULE_IDS = [
  "no-console",
  "no-restricted-imports",
  "no-restricted-syntax",
  "no-restricted-globals",
];

export const backendGuardrails = () => toConfig(backendLayers);
export const webGuardrails = () => toConfig(webLayers);
