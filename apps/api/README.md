# GAB API

The server always starts with database-backed Better Auth. It fails before listening if auth or delivery settings are missing, even in test mode. Unit tests can instead call `createApp` with a resolver and no auth handler, database or transport.

## Run locally

1. Start the local services described in the root README. Supply the variables below in your shell or in `apps/api/.env` (git-ignored; `dev` and `seed:admin` load it when present, shell values win); use Mailpit, never Resend, for local runs. For `pnpm dev` (web proxy defaults to port 4000), a working `apps/api/.env` is:

   ```dotenv
   PORT=4000
   DATABASE_URL=postgresql://gab:gab@127.0.0.1:55433/gab
   BETTER_AUTH_SECRET=<output of: openssl rand -hex 32>
   BETTER_AUTH_URL=http://127.0.0.1:5173
   WEB_URL=http://127.0.0.1:5173
   EMAIL_TRANSPORT=smtp
   SMTP_HOST=127.0.0.1
   SMTP_PORT=1025
   S3_ENDPOINT=http://127.0.0.1:58333
   S3_BUCKET=gab-files
   S3_ACCESS_KEY_ID=gab-local
   S3_SECRET_ACCESS_KEY=gab-local-secret
   ```

2. Run `pnpm --filter @gab/db db:deploy` with the direct database URL, then `pnpm --filter @gab/api... build`.
3. Provision a local admin: supply `ADMIN_EMAIL`, `ADMIN_NAME`, and `ADMIN_PASSWORD` and run `pnpm --filter @gab/api seed:admin`. Use a fictitious address ending in `@test.local`. The seed hashes the password, verifies the email and does not change an existing admin's password. It refuses production and never promotes an existing member.
4. Run `pnpm --filter @gab/api dev` (loads `apps/api/.env`) or `pnpm --filter @gab/api start` (built output; does not load `.env`, so export the variables first). Check `GET /health`, then sign in at `POST /api/auth/sign-in/email`. Browser requests must come from a trusted origin; include cookies when calling `GET /v1/me`.

| Variable                                                                                | Purpose                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` / `DIRECT_URL`                                                           | Runtime pooled PostgreSQL URL / direct URL for Prisma migrations. Local host: `127.0.0.1:55433`; application database: `gab`.                                                                                                                       |
| `BETTER_AUTH_SECRET`                                                                    | Private random secret of at least 32 characters. Keep it stable across instances.                                                                                                                                                                   |
| `BETTER_AUTH_URL`                                                                       | Public auth server origin, e.g. `http://127.0.0.1:3000`.                                                                                                                                                                                            |
| `WEB_URL`                                                                               | Web origin, e.g. `http://127.0.0.1:5173`. All reset links point here.                                                                                                                                                                               |
| `TRUSTED_ORIGINS`                                                                       | Comma-separated exact HTTP(S) origins (no paths or trailing slashes); include the web origin. Used by both CORS and Better Auth.                                                                                                                    |
| `AUTH_RATE_LIMIT_MAX`                                                                   | Requests per client IP and sensitive path per minute (default 5, range 1–99); other routes use 100/min. Counters are in PostgreSQL, including during tests.                                                                                         |
| `EMAIL_TRANSPORT`                                                                       | `smtp` for local/CI; `resend` for hosted environments. Resend is rejected in tests.                                                                                                                                                                 |
| `SMTP_HOST` / `SMTP_PORT`                                                               | For Mailpit: `127.0.0.1` / `1025`. This adapter uses neither authentication nor TLS.                                                                                                                                                                |
| `RESEND_API_KEY` / `EMAIL_FROM`                                                         | Key required for Resend; sender defaults to `no-reply@agricolagab.com`. Override the sender for local mail.                                                                                                                                         |
| `NODE_ENV` / `PORT` / `LOG_LEVEL`                                                       | Defaults: development, 3000, info. Production enables secure cookies.                                                                                                                                                                               |
| `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` / `S3_REGION` | File storage (S3 API: local SeaweedFS emulator, Cloudflare R2 when hosted). Optional, but set all four together; region defaults to `auto`. Without them, file upload/download routes return 503. Tests refuse any endpoint other than `127.0.0.1`. |
| `SENTRY_DSN`                                                                            | Optional exception reporting and 10% trace sampling.                                                                                                                                                                                                |
| `TEST_DATABASE_URL`                                                                     | Dedicated test database ending in `_test` (defaults to local `gab_test`). Tests migrate this database and truncate the five auth tables before each case.                                                                                           |
| `S3_TEST_ENDPOINT`                                                                      | Enables the storage emulator test (`test/files.emulator.test.ts`), e.g. `http://127.0.0.1:58333`; skipped when unset.                                                                                                                               |

## Account lifecycle

- Sign in as admin and send **only** `name` and `email` to `POST /api/auth/admin/create-user`. Better Auth 1.7.29 supports creating a user without a credential. The new role is `member`; there is no temporary password to disclose.
- The user calls `POST /api/auth/request-password-reset`. The email callback uses Better Auth's **token**, not its API callback URL: it sets the token query parameter on `WEB_URL/reset-password`. The web app submits the token and new password to `POST /api/auth/reset-password`. The link lasts one hour, is single-use, and redemption revokes existing sessions. Delivery runs asynchronously; a transport failure is logged without message contents and does not change the public response. This is best-effort delivery, not a durable queue.
- After first sign-in, request an `email-verification` OTP at `/api/auth/email-otp/send-verification-otp` and confirm at `/api/auth/email-otp/verify-email`. For an address change, use `request-email-change` and `change-email` under the same prefix. The new address receives the code; the account ID and role do not change.
- Ban or unban through the admin plugin rather than deleting users. Session resolution reads the database; cookies are HttpOnly and SameSite=Lax. Use a same-origin rewrite in the demo. In production the API must **only** be reachable through its one trusted proxy, which must set the forwarded client IP. Direct local requests use the socket address.
- The admin-copyable reset link is not implemented here (T7).

Run `pnpm test` with local PostgreSQL and Mailpit. The SMTP integration checks the message via Mailpit at `http://127.0.0.1:8025`; only that case may skip if Mailpit is unreachable. API contracts: `GET /v1/openapi.json`.
