# Feature: Phase 0 — Technical foundation

Locator: `odd/tasks/fase-0-cimiento.md` · Engram mirror: `odd/fase-0-cimiento/tasks`
Source of truth for scope: `PLAN.md` §14 "Fase 0" (plus §4, §6, §7, §11, §12, §13).

## Objective

Monorepo + API with Better Auth + empty authenticated web app + CI, deployable to the demo environment.

## Done when (from PLAN.md)

On the demo: an admin creates a user, shares the set-password link, the user signs in to an empty authenticated screen and confirms their email with an OTP; banning them kills the session. CI is green.

## Constraints

- Stack and decisions fixed in PLAN.md §2. Artifacts in English.
- No real email from local/CI (Mailpit only). No secrets in the repo.
- Docker is NOT available in this WSL distro yet (needs Docker Desktop WSL integration) — blocks T2 verification and any test needing Postgres/Mailpit.
- External consoles (Vercel, Railway, Supabase, R2, Resend DNS, Sentry, GitHub repo) are human-owned (T10).

## Delivery

- Forecast: ~3,500 authored changed lines (well over the ~400 budget) → chain strategy required before first source commit.
- Strategy: `ask-on-risk` · chain strategy: `feature-branch-chain` (user, 2026-12-03). Slices merge into `feat/fase-0-cimiento`; one final merge to `main`.
- Slice boundaries: S1 = T1 (branch `feat/fase-0-t1-monorepo`).
- Writer: Codex CLI (`codex exec`) as bounded writer per task when suitable; Claude orchestrates and verifies.

## Tasks

- [x] T1 Monorepo scaffold: pnpm workspaces, Turborepo, `packages/config` (tsconfig, ESLint, Prettier), Husky + lint-staged, `.gitignore`, `.nvmrc`. Route: delegated (Codex). Check: `pnpm install && pnpm lint && pnpm typecheck`.
- [ ] T2 `docker-compose.yml` (Postgres, MinIO, Mailpit) + `.env.example`. Route: inline. Check: `docker compose up -d` healthy (needs Docker).
- [x] T3 `packages/shared` (Zod schemas, error shape, constants) + `packages/db` (Prisma: `url`=pooled, `directUrl`=direct; Better Auth tables + rate limit table). Route: delegated. Check: `prisma validate`, unit tests.
- [ ] T4 `apps/api` skeleton: Express, pino (redaction), Sentry init, stable error shape, `/health`, `/v1/me`, OpenAPI stub. Route: delegated. Check: Vitest + Supertest.
- [ ] T5 `EmailSender` port with `resend` and `smtp` adapters selected by `EMAIL_TRANSPORT`. Route: delegated. Check: unit tests (fake transport).
- [ ] T6 Better Auth: emailAndPassword (`disableSignUp`), `admin`, `emailOTP` (changeEmail, expiresIn, allowedAttempts), DB rate limit + custom rules, `revokeSessionsOnPasswordReset`, admin seed. Route: delegated. Check: Supertest auth suite against Postgres + Mailpit.
- [ ] T7 `POST /v1/admin/users/:userId/reset-link` + contract test (generate with custom endpoint, redeem with native `resetPassword`). Route: delegated. Check: integration test.
- [ ] T8 `apps/web` skeleton: Vite, Tailwind, shadcn/ui, TanStack Router/Query, login, set-password, OTP verify, empty authenticated home, admin users screen; `vercel.json` rewrite `/api/*`. Route: delegated. Check: Vitest + RTL + MSW, build.
- [ ] T9 GitHub Actions CI: install, lint, format, typecheck, tests (Postgres + Mailpit services), build web/api. Route: delegated. Check: workflow lint / first run.
- [ ] T10 External setup (human): Supabase demo project, Railway Pro service, Vercel project, R2 demo bucket + CORS, Resend domain (DKIM + SPF/MX on `send`), Sentry projects, GitHub remote, secrets. Smoke test: real email from Railway.

## Progress

- 2026-12-03: PLAN.md analyzed, feature document created. Repo has no commits yet; on `main` (branch before first commit).

- 2026-12-03: Chain strategy `feature-branch-chain`. Base commit `b11cff3` on `feat/fase-0-cimiento`.
- 2026-12-03: T1 done by Codex (`codex exec`, workspace-write + network). Commit `f6ddf29` on `feat/fase-0-t1-monorepo` (20 files, +1788 incl. lockfile). Checks (parent re-run): `pnpm install --frozen-lockfile` 0, `pnpm lint` 0, `pnpm typecheck` 0, `pnpm format:check` 0; Husky pre-commit ran lint-staged OK. Note: Codex `-o` result file was not written; verification done by parent.
- 2026-12-03: RDD assess on `b11cff3..f6ddf29`: risk `high`, review_due `high_risk`. Native review preflight blocked at `intended_untracked_selection_required` (untracked `.atl/`); selection JSON schema undocumented → review status: pending/blocked.
- 2026-12-03: User added `/.atl` to `.gitignore` (commit `e268fb2`); tracker commit `284a5e8`. Re-assess `b11cff3..284a5e8`: risk `medium`, `slice_budget_reached`. Consent: granted. Lens: reliability. Outcome: approved and acknowledged (lineage `review-d670c0ab969bea0e`). Reviewed boundary advances to `284a5e8`.
- Follow-ups (non-blocking, from review): R3-001 Node floor `>=22` / `.nvmrc` `22` is wider than lint-staged 17 needs (>=22.22.1, unverified) → pin `engines.node` and `.nvmrc` to `22.22.1`+. R3-002 Turbo `lint` cache may not invalidate when root `eslint.config.js` changes → add it to `globalDependencies`. Fold both into T3.

- 2026-12-03: `main` created at `b11cff3` (it never existed: repo was unborn) and pushed to `origin` (`github.com/sistemasgab/gestor_proyectos`). Feature branches are not pushed yet.

- 2026-12-03: S1 merged into `feat/fase-0-cimiento` (`ad1d01e`, `--no-ff`). S2 = T3 on `feat/fase-0-t3-shared-db`.
- 2026-12-03: T3 done by Codex (reported `partial`: fresh install blocked by pnpm build approval). Parent fix: `pnpm approve-builds prisma @prisma/engines` → `allowBuilds` in `pnpm-workspace.yaml`. Commit `878e9fc` (20 files, +2266/−41 incl. lockfile). Checks (parent re-run): `pnpm install --frozen-lockfile` 0, lint 0, typecheck 0, test 0 (shared 7/7), build 0, format:check 0, `prisma validate` OK. RED observed by Codex (shared tests failed before `src/index.ts` existed), then GREEN.
- T3 decisions: Prisma 7.10.1 pinned (npm `latest` is 8.0.0-rc; Better Auth adapter does not support Prisma 8 yet). Runtime client uses `@prisma/adapter-pg` on pooled `DATABASE_URL`; migrate CLI reads `DIRECT_URL` from `packages/db/prisma7.config.ts` (CLI confirmed "Loaded Prisma config from prisma7.config.ts"). Schema: `User`, `Session`, `Account`, `Verification`, `RateLimit` only. Zod 4.6.7. Node floor `>=22.22.1` (closes T1 R3-001); Turbo `globalDependencies` on root configs (closes T1 R3-002).
- T3 review: risk `medium`, consent granted, lens reliability, approved and acknowledged (lineage `review-9cef25509196b5a6`). Boundary advances to `878e9fc`. Findings (non-blocking): R3-001 config file discovery — already disproven by CLI output; R3-002 `getPrismaClient` has no tests → add unit tests (missing/empty `DATABASE_URL` throws, singleton reuse) in T4.
- Gotcha for T6: Better Auth `admin` plugin default role is `user`; configure `defaultRole: "member"`.

## Next step

Merge S2 into `feat/fase-0-cimiento` (user decision), then T4 (API skeleton) + `getPrismaClient` tests. T2 still needs Docker.
