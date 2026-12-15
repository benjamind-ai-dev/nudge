# Nudge — Project Instructions

Nudge is a B2B accounts receivable follow-up automation tool. Customers connect their invoicing system, define automated follow-up sequences, and Nudge handles reminders, escalations, and payment tracking.

## Tech Stack

| Layer | Technology |
|---|---|
| Backend API | NestJS 11, Express, TypeScript |
| Background jobs | NestJS + BullMQ, Redis |
| Frontend | React 19, Vite, Tailwind CSS 4, shadcn/ui |
| Database | PostgreSQL 18, Prisma ORM |
| Auth | Clerk |
| Email | Resend |
| SMS | Twilio |
| AI | Claude API (Anthropic SDK) |
| State management | Zustand (client), TanStack Query (server) |
| Validation | Zod |
| Monorepo | Turborepo, pnpm workspaces |

## Monorepo Structure

```
apps/
  api/          → NestJS REST API (port 3000)
  worker/       → NestJS BullMQ background worker
  web/          → React + Vite frontend (port 5173)
packages/
  database/     → Prisma schema, migrations, client
  shared/       → Shared types, Zod schemas, constants, utils
  eslint-config/→ Shared ESLint configuration
```

## Architecture Rules

- All API endpoints live in `apps/api`
- All background jobs live in `apps/worker`
- All frontend code lives in `apps/web`
- Shared types, Zod schemas, and constants live in `packages/shared`
- Prisma schema and migrations live in `packages/database`
- Never import from `apps/*` into `packages/*`
- Never import between apps (`apps/api` must not import from `apps/worker`)

## Commands

```bash
pnpm dev                # Start all apps
pnpm build              # Build everything
pnpm lint               # Lint everything
pnpm typecheck          # Type-check everything
pnpm test               # Run all tests

# Per-app
pnpm --filter @nudge/api dev
pnpm --filter @nudge/web dev
pnpm --filter @nudge/worker dev

# Database
pnpm --filter @nudge/database db:migrate
pnpm --filter @nudge/database db:push
pnpm --filter @nudge/database db:studio
pnpm --filter @nudge/database db:seed
```

## Infrastructure

```bash
docker compose up -d    # Start PostgreSQL + Redis
```

- PostgreSQL: `localhost:5432` (user: postgres, pass: postgres, db: nudge)
- Redis: `localhost:6379`

## Rules

Detailed coding rules are in `.claude/rules/` and are loaded automatically:

- `backend.nestjs.rule.md` — Onion architecture, modules, DI, Prisma, BullMQ
- `frontend.react.rule.md` — ViewModel pattern, pages, queries, components
- `naming.rule.md` — File, class, variable, database, and route naming
- `forbidden.rule.md` — Banned patterns and libraries
- `testing.rule.md` — Test frameworks, conventions, what to test where
- `pr-size.rule.md` — Per-PR file cap (≤16 target, ≤20 hard) and Part-N split process

## How we verify work (enforced)

Building is cheap; proving it works is the job. These are enforced by tooling, not goodwill.

**1. Done means proven.** A task is done only when you show evidence, not when the code looks right. A Stop hook (`.claude/hooks/verify-on-stop.sh`) runs lint, typecheck, tests and the tenant-scope check on every package you changed, and blocks you from finishing if they fail. Never weaken, skip or delete a check to get past it. If a failure is unrelated to your change (docker down, DB behind migrations, a known flaky test), say so explicitly.

**2. Use it like a user.** Passing tests is not the proof. Before saying done, exercise the change the way a customer would and show the output:
- API change: call the real endpoint on the running local API and show the response.
- Worker/job change: enqueue one real job locally and show what came out (DB row, log line). Never against real customers' data.
- Web change: open the page with Playwright MCP, click through the flow, show a screenshot.
- Money: compare every amount to hand-computed cents.

**3. The builder doesn't grade.** Every change, however small, finishes with a review from a fresh context (`/code-review` on `main...HEAD`) that never saw how the code was written; report what it found. The builder never decides a change is too small to review. After dealing with the findings, run `node scripts/mark-reviewed.mjs`, and only then: running it without a review is the builder grading itself. A git pre-push hook (`.githooks/pre-push`, installed by `pnpm install`) refuses any push by Claude that sends a commit other than the marked one, so a commit added after the review needs a new review; deletes are allowed. `.claude/hooks/require-review-before-push.sh` stops it being switched off (`--no-verify`, changing `core.hooksPath`). The hooks check that the mark matches; they cannot check that a review happened. Only Claude Code's pushes are checked (`CLAUDECODE=1`): other agents (Codex, Domios workers) must follow this rule without the hook. A branch cut before the hook existed has no `.githooks/pre-push`, so Claude's push from it is refused until `main` is merged in. The mark belongs to the checkout or worktree where it was made: push a branch from there. Tests: `pnpm test:push-guard` (in `pnpm verify` and CI).

**4. One-way doors need a human.** Sending (Resend email, Twilio SMS), charging (Stripe), deleting, migrating a shared DB (`db:deploy`, `db:push`, `migrate reset`), pushing, and deploying (Vercel, Railway) cannot be undone. These commands require approval in `.claude/settings.json`; never route around that (e.g. via a script). Code that sends or charges must be exercised against test/sandbox keys only.

**5. Every correction becomes a check.** When the user corrects you on something that could happen again, don't just add a line to a rules file: propose a check that fails automatically (a lint rule in `packages/eslint-config/guardrails.js`, a test, or a script in `scripts/`), and build it.

### Guardrails

- `packages/eslint-config/guardrails.js` turns the rules in `.claude/rules/` into lint errors: onion layers (`domain/` pure, `application/` never imports `infrastructure/` or Prisma), forbidden libraries, no default exports, no `process.env` outside config, no `console`, no cross-app imports.
- `scripts/check-tenant-scope.mjs` fails any Prisma read/update/delete on a tenant model whose `where` lacks `businessId`. A legitimately cross-tenant query needs `// tenant-scope: <reason>` on the line above.
- A git pre-commit hook (`.githooks/pre-commit` → `scripts/security-review.mjs`) has `claude -p` review the staged diff of Claude's commits for secrets, PII, tenant scoping, injection, auth and response leaks. It refuses the commit on a finding, and also when the review can't run, times out or the diff is too big. Fix the finding, or split the commit. In a merge it reviews only what you add on top of git's own merge result. `.claude/hooks/commit-tripwire.mjs` stops it being switched off (`--no-verify`/`-n`, clearing `CLAUDECODE`). Tests: `pnpm test:security-review`.
- Existing violations are grandfathered in `guardrail-baseline.json` / `tenant-scope-baseline.json`. These lists may only shrink: never add entries by hand. After fixing one, run `pnpm guardrails:baseline` to prune it.
- `pnpm verify` runs everything CI runs.

## Deferred Frontend Work

Some frontend work is designed and wanted but **blocked** because the page it belongs to doesn't exist yet (e.g. the Settings page). It's tracked in `docs/frontend-deferred/NOTES.md`.

**Before starting any frontend task, read that file.** If your task relates to a note there — or your change touches a page/feature it mentions — account for it (build the deferred piece, or wire the seam so it isn't forgotten). When you defer a new piece of frontend work for the same reason, add it there.

## Skills

Two expert skills carry the exact code patterns (the rules above say *what*; these show *how*). Invoke the matching skill when building in that area — and when dispatching a subagent for backend or frontend work, instruct it to invoke the relevant skill first:

- **`nestjs-expert`** — building/modifying NestJS modules, controllers, use cases, processors, or domain entities in `apps/api` or `apps/worker`.
- **`react-viewmodel-expert`** — building/modifying pages, view models, components, query hooks, or stores in `apps/web` (ViewModel pattern: page = glue, view model = logic, query hooks wrap the typed API client, components are dumb).
