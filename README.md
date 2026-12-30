# GAB Project Manager

This monorepo hosts tooling for GAB's internal project management system.
Shared TypeScript, ESLint, and Prettier settings live in `packages/config`.

## Getting started

Use the latest Node.js 22 patch (`nvm install`) and pnpm 12.21.0. From the repository root, run:

```sh
pnpm install
pnpm infra:up   # docker compose: Postgres 17 + Mailpit
```

### Local infrastructure

| Service        | Host address                | Notes                                                                                                      |
| -------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| PostgreSQL     | `127.0.0.1:55433`           | user/password `gab`/`gab`; databases `gab` (dev), `gab_test`                                               |
| Mailpit        | SMTP `1025`, web/API `8025` | catches every outgoing email; open <http://localhost:8025>                                                 |
| S3 (SeaweedFS) | `127.0.0.1:58333`           | local file storage; buckets `gab-files` (dev), `gab-files-test`; key/secret `gab-local`/`gab-local-secret` |

Local environment values:

```sh
DATABASE_URL=postgresql://gab:gab@127.0.0.1:55433/gab
DIRECT_URL=postgresql://gab:gab@127.0.0.1:55433/gab
TEST_DATABASE_URL=postgresql://gab:gab@127.0.0.1:55433/gab_test
EMAIL_TRANSPORT=smtp
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
S3_ENDPOINT=http://127.0.0.1:58333
S3_BUCKET=gab-files
S3_ACCESS_KEY_ID=gab-local
S3_SECRET_ACCESS_KEY=gab-local-secret
```

Use `127.0.0.1`, not `localhost`: on WSL `localhost` may reach a different server on the Windows host. Never point local or CI email at Resend. Local and CI file storage use the SeaweedFS emulator above, never real R2.

## Commands

- `pnpm lint` and `pnpm typecheck` check the workspace.
- `pnpm format` formats files; `pnpm format:check` checks without writing.
- `pnpm dev`, `pnpm build`, and `pnpm test` run matching package scripts as applications are added.

## E2E

Playwright specs in `e2e/` drive the real web app and API against the local services; they are local-only and not part of CI. They cover the main board flow (sign in with the seed admin, open "Departamento de sistemas", create a task, set status, assign the member, comment, attach a file, then the member opens the notification) and password recovery through Mailpit.

```sh
pnpm infra:up                                         # Postgres, Mailpit, SeaweedFS
pnpm --filter @gab/db db:deploy                       # with DIRECT_URL set (see apps/api/README.md)
pnpm --filter @gab/e2e exec playwright install chromium
pnpm e2e                                              # = pnpm --filter @gab/e2e e2e
```

- Prerequisite: a working `apps/api/.env` (see `apps/api/README.md`).
- Each run first executes the idempotent `pnpm --filter @gab/api seed:demo`.
- Playwright reuses an API on `127.0.0.1:4000` and a web server on `127.0.0.1:5173` when they are running; otherwise it starts both (the API with a raised sign-in rate limit) and stops them afterwards.
- Task, comment and file names are unique per run, so leftover data never breaks a run.
- On Linux or WSL (Ubuntu), Chromium may need system libraries once: `sudo apt-get update && sudo apt-get install -y libnss3 libnspr4`. (`sudo pnpm …` fails because sudo's `PATH` does not include a user-level pnpm.)
- Failures keep a trace under `e2e/test-results/`; open it with `pnpm --filter @gab/e2e exec playwright show-trace <trace.zip>`.
