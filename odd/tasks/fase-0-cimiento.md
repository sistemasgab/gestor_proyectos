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
- [x] T2 `docker-compose.yml` (Postgres 17 + Mailpit, loopback-only ports) + local env documented in root `README.md`. Delivered without MinIO (image unavailable → Phase 1) and without `.env.example` (writes to `.env*` denied by user permissions). Route: inline. Check: `docker compose up -d --wait` healthy.
- [x] T3 `packages/shared` (Zod schemas, error shape, constants) + `packages/db` (Prisma: `url`=pooled, `directUrl`=direct; Better Auth tables + rate limit table). Route: delegated. Check: `prisma validate`, unit tests.
- [x] T4 `apps/api` skeleton: Express, pino (redaction), Sentry init, stable error shape, `/health`, `/v1/me`, OpenAPI stub. Route: delegated. Check: Vitest + Supertest.
- [x] T5 `EmailSender` port with `resend` and `smtp` adapters selected by `EMAIL_TRANSPORT`. Route: delegated. Check: unit tests (fake transport).
- [x] T6 Better Auth: emailAndPassword (`disableSignUp`), `admin`, `emailOTP` (changeEmail, expiresIn, allowedAttempts), DB rate limit + custom rules, `revokeSessionsOnPasswordReset`, admin seed. Route: delegated. Check: Supertest auth suite against Postgres + Mailpit.
- [x] T7 `POST /v1/admin/users/:userId/reset-link` + contract test (generate with custom endpoint, redeem with native `resetPassword`). Route: delegated. Check: integration test.
- [x] T8 `apps/web` skeleton: Vite, Tailwind, shadcn/ui, TanStack Router/Query, login, set-password, OTP verify, empty authenticated home, admin users screen; `vercel.json` rewrite `/api/*`. Route: delegated. Check: Vitest + RTL + MSW, build.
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

- 2026-12-03: S2 merged into `feat/fase-0-cimiento` (`a52a467`). S3 = T4 on `feat/fase-0-t4-api`.
- 2026-12-03: T4 done by Codex (`done`). Commit `51b5236` (19 files). Express 5.3.0, Sentry 11.23.0 (instrument before dynamic import of Express), pino logs route templates (never raw URLs), OpenAPI via Zod 4 `z.toJSONSchema`, `DATABASE_URL` optional for now, `esbuild` build approved (tsx). Parent checks: frozen install 0, lint 0, typecheck 0, test 0 (23: api 12, db 4, shared 7), build 0, format 0; smoke: `/health` 200 + `x-request-id` echo, `/v1/me` 401, unknown 404, SIGTERM exit 0. Closes T3 R3-002 (`getPrismaClient` tests).
- T4 review: risk `high` (auth seam), consent granted, 4 lenses. `correction_required` on R3-001/R4-listen-error (CRITICAL): `app.listen` callback ignored bind errors → logged "API listening" and exited 0 on EADDRINUSE. RED reproduced (occupied port → exit 0); fix `7c2a170` logs fatal + exit 1; GREEN: occupied port exit 1, free port `/health` 200. Targeted validation approved; acknowledged (lineage `review-9b9b05fcc0d6ca7f`). Boundary advances to `7c2a170`.
- T4 follow-ups (non-blocking) → fold into T6 (next API-touching task): R3-004/R4-unlogged-500 log 5xx causes even without Sentry; R3-003/R4-session-zod-400 malformed session user must be 500, not 400; R3-002/R4-bodyparser-500 map all 4xx body-parser errors by status; R1-001 validate/limit `x-request-id` (e.g. ≤128 chars, safe charset) else generate; R2-001 single source for sensitive key list in `logging.ts`; R2-002 name shutdown timeouts.

- 2026-12-03: S3 merged into `feat/fase-0-cimiento` (`852416e`). S4 = T5 on `feat/fase-0-t5-email`.
- 2026-12-03: T5 done by Codex (`done`). Commit `5ac1be4` (10 files, 465 lines). `apps/api/src/email/` port + `resend` (SDK 6.41.0, `{ data, error }` → `EmailDeliveryError`) + `smtp` (nodemailer 10.6.3, Mailpit: no auth, `ignoreTLS: true`) + 3 templates (HTML-escaped, reset URL must be http(s)) + `FakeEmailSender`. `EMAIL_TRANSPORT` optional until T6 creates a sender; `resend` rejected under `NODE_ENV=test`. Logs: tag, message id, recipient domain, duration only. RED observed (env assertions + missing module), GREEN. Parent checks: frozen install 0, lint 0, typecheck 0, test 0 (api 25), build 0, format 0; smoke without email env `/health` 200, SIGTERM 0; `NODE_ENV=test EMAIL_TRANSPORT=resend` refuses to boot.
- T5 review: risk `medium`, consent granted, lens reliability, approved and acknowledged (lineage `review-f1f05bc7fb0d7199`). Boundary advances to `5ac1be4`. Follow-ups (non-blocking) → T6: R3-001 add timeouts to both adapters (Resend abort/deadline; nodemailer `connectionTimeout`/`greetingTimeout`/`socketTimeout`); R3-002 test invalid-recipient path (rejected, no transport call, raw input not logged); R3-003 test non-http(s)/unparseable reset URL rejection.

- 2026-12-03: User decided: Gentle AI review does the full code reading; parent verifies behavior. Docker Desktop WSL integration now works (Docker 29.8, Compose 5.5). S4 merged (`82867b2`).
- 2026-12-03: T2 done inline on `feat/fase-0-t2-docker`, commit `a42a12b`: Postgres `17-alpine` (matches Supabase) on host `127.0.0.1:55433` (5432 = local Ubuntu Postgres, 5433 = something on the Windows host answering in Spanish, 5434 = another project), init script creates `gab_test`; Mailpit `v1.34.1` on 1025/8025; root scripts `infra:up`/`infra:down`; README local-infra section. Deviations: no MinIO (`minio/minio` image no longer pullable) → S3/R2 emulator decided in Phase 1; `.env.example` NOT created (user permission settings deny `.env*` writes) → env values documented in README. Checks: `docker compose up -d --wait` healthy, `psql` to `gab_test` OK, `prisma db push` to `gab_test` created 5 tables, Mailpit API v1.34.1 + SMTP banner OK, lint 0, format 0. Assess: medium, `under_budget` → reviewed together with T6 (T6 branch `feat/fase-0-t6-auth` stacked on T2).
- Gotcha: use `127.0.0.1`, not `localhost`, on this WSL machine.

- 2026-12-03: T6 done by Codex (`done`). Commit `ad83399`. Better Auth + Prisma adapter 1.7.29; all PLAN §6 option names verified against docs; admin `defaultRole: "member"`, single role enforced (plugin accepted role arrays); admin creates users with name+email only, no credential (user sets it via native reset, which creates the credential); reset email links to `WEB_URL/reset-password?token=…`; OTP hashed, 6 digits, 300 s, 5 attempts; change email via OTP to new address; rate limit always on, `storage: "database"`, strict custom rules; migration `20261203000000_auth_foundation` (CLI generate matched schema); admin seed `seed:admin` (local only). API boot now requires `DATABASE_URL`, email transport, `BETTER_AUTH_SECRET` (≥32), `BETTER_AUTH_URL`, `WEB_URL`. All 8 T4/T5 follow-ups closed. RED observed then GREEN.
- T6 parent checks: frozen install 0, lint 0, typecheck 0, test 0 (api 44 against Postgres incl. real Mailpit case), build 0, format 0. Built-server smoke (13/13 PASS): admin sign-in 200; public sign-up 400; admin create-user 200, role member, no password in response; reset request 200; email in Mailpit with token; reset 200; token reuse 400; user sign-in 200; `/v1/me` 200 member; ban 200; banned session `/v1/me` 401; banned sign-in 403. No token/password in server log.
- S5 (T2+T6) review: risk `high`, consent granted, 4 lenses, approved without correction, acknowledged (lineage `review-5be7c1bdb1830b5b`). Boundary advances to `e812f6e`. Inline fixes after review: R1-001/R1-002 compose ports bound to `127.0.0.1`; R2-001 T2 line updated.
- S5 follow-ups (non-blocking) → T7: R3-001/R4-001 pino `err` serializer copies all enumerable props/messages → whitelist error fields (name, code, stack w/o message payloads where risky); R4-002 log delivery error name/code on auth email failure; R4-003/R3-005 shutdown: `Promise.allSettled` + finally; R4-004 track in-flight auth emails on shutdown; R2-002 single constants for reset/OTP lifetimes; R2-003 comment the disabledPaths/create-user guard policy; R3-002 tests for disabled routes and rejected OTP types; R3-003 test spoofed `x-forwarded-for`/private IP header cannot get a fresh rate-limit bucket; R3-004 seed-admin tests; R3-006 require Mailpit when `CI` is set. R1-003 (security): change email needs only a code to the NEW address — someone with a stolen session could take over the account → require re-auth (fresh session/password) for change email; confirm with user.

- 2026-12-03: S5 merged (`0e0e007`). S6 = T7 on `feat/fase-0-t7-reset-link`.
- 2026-12-03: T7 done by Codex (`done`). Commit `a9e01c0` (13 files, 537 lines). `POST /v1/admin/users/:userId/reset-link`: admin only, DB-backed limit 10/admin/15 min, rotates all prior reset tokens (email and admin) under a DB lock, token format verified in installed source (`better-auth/dist/api/routes/password.mjs:73-78`: `generateId(24)`, `reset-password:<token>`, value = user id), TTL `RESET_LINK_TTL_MINUTES` default 20 (15–30), `{ url, expiresAt }` + `Cache-Control: no-store`; 400 bad id / 404 unknown / 409 banned. Minimal `activityLog` table (migration `20261203010000_activity_log_reset_links`). Concurrent redemption: 200 + 400. Change email now requires a fresh session (native `freshSessionMiddleware`, 10 min) → stale gets 403 `SESSION_NOT_FRESH`. All S5 follow-ups closed. RED 6 failures → GREEN.
- T7 parent checks: frozen install 0, migrate deploy (no pending), lint 0, typecheck 0, `CI=1 pnpm test` 0 (api 64, none skipped), build 0, format 0. Built-server smoke 23/23 (T6 flow + link 200, second link invalidates first, native redeem 200, single use, member 403, unknown valid-format id 404, banned 409). No tokens in API log; 4 `user.reset_link_created` rows, none containing token/URL.
- S6 review: risk `high`, consent granted, 4 lenses, approved without correction, acknowledged (lineage `review-b533bbe6f41addae`). Boundary advances to `a9e01c0`.
- S6 follow-ups (non-blocking): R1-001 (security) reset-link issuance accepts any valid admin session — a stolen/old admin session can take over any account incl. other admins → require fresh session like change email; R3-001 expired temporary ban (`banExpires` in the past, flag not yet cleared) wrongly gets 409; R4-001 log which shutdown step failed; R2-001 comment `lastRequest` = window start in admin quota; R2-002 name token length 24 + `reset-password:` prefix as Better Auth contract constants; R2-003 explain `result.value === false` (Sentry flush); R3-002 assert a stack frame survives `serializeError`.

- 2026-12-03: User approved S6 hardening before T8 and decided UI + email copy language = neutral Spanish (code/docs stay English).
- 2026-12-03: T7 hardening by Codex (reported `partial` only because its sandbox could not lock the pnpm store; parent frozen install 0). Commit `0699741` (10 files, 203 lines): reset-link requires fresh admin session (shared native freshness middleware, 403 `SESSION_NOT_FRESH`, no token/audit row on stale), expired temporary ban no longer 409, shutdown logs failed step (`src/shutdown.ts`), contract constants named, readability fixes, stack-frame assertion. RED → GREEN. Parent checks: lint/typecheck/build/format 0, `CI=1 pnpm test` 0 (api 71). Smoke 23/23 after clearing dev `rateLimit` rows (repeated smoke runs hit the persisted sign-in limit → 429, confirming DB-backed limits survive restarts). No tokens in log.
- Hardening review: risk `high`, consent granted, 4 lenses, approved without correction, acknowledged (lineage `review-e1660abc52529cb4`). Boundary advances to `0699741`. Follow-ups (non-blocking, low): R4-001 log shutdown step failures as they happen, not after all settle; R2-001 comment the `SESSION_NOT_FRESH` early-return branch; R2-002 derive `601_000` from the freshness constant; R3-001 test clean shutdown → exit 0 and HTTP-close/email-drain failures.

- 2026-12-03: S6 merged (`c8873c0`). S7 = T8 on `feat/fase-0-t8-web`.
- 2026-12-03: T8 done by Codex (`done`). Commit `6f2dfb6` (23 files, 2736 lines). React 19.3, Vite 8.4, TS 6.0, Tailwind 4.3 (Vite plugin), shadcn/ui (only `Input` copied so far), TanStack Router 1.170 (typed, code-based) + Query 5.108, RHF 7.92 + Zod 4, Better Auth client 1.7.29 (admin + emailOTP), opt-in `@sentry/react`. Screens: login, forgot/reset password (also onboarding), home with verify banner, verify email OTP, change email with `SESSION_NOT_FRESH` re-auth, admin users (create, ban/unban, show-once reset link). Spanish copy with "usted"; T5 email templates translated. Dev proxy `/api` + `/v1`; `apps/web/vercel.json` rewrites with `REPLACE-WITH-RAILWAY-API-HOST` placeholder + SPA fallback. RED → GREEN. Build warns: one chunk > 500 kB.
- T8 parent checks: frozen install 0, lint 0, typecheck 0, build 0, `CI=1 pnpm test` 0 (98: web 16, api 71, shared 7, db 4); format failed on local `.impeccable/` skill cache → added to `.prettierignore` (`6d2b921`), then 0. Proxy smoke via `vite preview` + built API: `GET /` 200 `lang="es"`, `/admin/users` SPA fallback 200, `/v1/me` 401 JSON, sign-in 200 with `HttpOnly; SameSite=Lax` cookie.
- S7 review: risk `high`, consent granted, 4 lenses, approved without correction, acknowledged (lineage `review-8d7555a45dfc2f05`). Boundary advances to `6d2b921`.
- S7 follow-ups (non-blocking) → T8 hardening: forgot-password ignores `requestPasswordReset` errors (429/5xx shown as success); Sentry top-level await blocks app startup if the chunk fails; `beforeSend` drops exception type/stack; router `defaultErrorComponent` reports nothing; `issueLink` crashes on non-JSON error bodies (loses status); session-ended dispatched twice (unwrap + QueryCache onError); tests for password mismatch/too short/malformed OTP and reset request body; `PAGE_SIZE` constant + rename `page` → `offset`.

## Next step

T8 hardening (S7 follow-ups) on `feat/fase-0-t8-web`, merge S7, then T9 (CI). T10 is human-owned.
