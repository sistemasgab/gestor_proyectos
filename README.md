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
