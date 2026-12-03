# GAB API

From the repository root, run `pnpm --filter @gab/api... build` then
`pnpm --filter @gab/api start`. Check `GET /health`; it never opens a database
connection. The default session resolver denies `GET /v1/me` until Better Auth
is connected. The contract is available at `GET /v1/openapi.json`.

| Variable          | Behavior                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`        | `development` (default), `test`, or `production`. Only development uses pretty logs.                                                                     |
| `PORT`            | Listening port; defaults to 3000.                                                                                                                        |
| `LOG_LEVEL`       | Pino threshold; defaults to `info`.                                                                                                                      |
| `TRUSTED_ORIGINS` | Comma-separated exact HTTP(S) origins, without trailing slashes. Empty by default (no cross-origin browser access).                                      |
| `SENTRY_DSN`      | Optional. Enables error reporting and 10% trace sampling.                                                                                                |
| `DATABASE_URL`    | Optional pooled PostgreSQL URL. Neither health nor the placeholder session resolver queries a database. Require it when wiring database-backed sessions. |
| `EMAIL_TRANSPORT` | Optional until auth uses email. Set `smtp` for local/CI Mailpit or `resend` for demo/production. Resend is rejected at startup in test mode.             |
| `EMAIL_FROM`      | Bare sender address; defaults to `no-reply@agricolagab.com`.                                                                                             |
| `RESEND_API_KEY`  | Required at startup when transport is `resend`.                                                                                                          |
| `SMTP_HOST`       | Required when transport is `smtp` (e.g. `localhost` or the CI Mailpit service name). SMTP uses neither authentication nor TLS.                           |
| `SMTP_PORT`       | Required when transport is `smtp` (usually `1025` for Mailpit).                                                                                          |

Package scripts: `dev` (tsx watch), `build` (TypeScript to dist), `start`
(Node), `test` (Vitest and Supertest), `lint`, and `typecheck`.
Build workspace dependencies before running package scripts directly.
Railway must be the single trusted reverse proxy; revisit the hop count if the deployment topology changes.
