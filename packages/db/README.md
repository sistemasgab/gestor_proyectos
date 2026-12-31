# Database package

Generate the client with `pnpm --filter @gab/db db:generate`. Schema validation and generation do not require credentials or a running database.

| Exported variable | Used by                          | Supabase connection format (placeholders only)                                                                                                       |
| ----------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`    | Application: `getPrismaClient()` | `postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=verify-full`                       |
| `DIRECT_URL`      | Prisma CLI: migrations           | `postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres?sslmode=require&sslaccept=strict&sslcert=/path/to/ca.crt` |

Use the host from your project's Connect panel and URL-encode the password. Supply the appropriate trusted CA for certificate verification. The transaction pooler cannot preserve session state; do not use named prepared statements. Never run migrations against the transaction pooler.

Prisma's migration engine accepts `sslmode=verify-full` but does not verify anything with it: only `sslaccept=strict` rejects a wrong certificate or host, with `sslcert` pointing to the Supabase CA.

From the repository root, run `pnpm --filter @gab/db <command>`:

| Command          | Purpose                                                |
| ---------------- | ------------------------------------------------------ |
| `db:validate`    | Check the Prisma schema                                |
| `db:generate`    | Generate the client consumed by the package build      |
| `db:migrate`     | Create and apply a migration on a development database |
| `db:deploy`      | Apply existing migrations on a deployment database     |
| `db:deploy:demo` | Apply existing migrations on the Supabase demo         |

Phase 1 adds workspace and board data alongside the authentication and activity tables. Email OTP uses verification records. When wiring Better Auth, configure the admin plugin's default role as `member` rather than its built-in `user`.

## Demo migrations

1. In the Supabase dashboard, download the CA certificate (Database Settings, SSL Configuration) to `packages/db/.env.demo.ca.crt`.
2. Create `packages/db/.env.demo` with the **Session pooler** string (port 5432): `DIRECT_URL='postgresql://...'`. Percent-encode reserved characters in the password.
3. Run `pnpm --filter @gab/db db:deploy:demo`.

Git ignores both files. The command reads only that file, adds the TLS options itself, and refuses hosts outside Supabase and the transaction pooler. It cannot tell a demo project from a production one: check the project it prints, and never keep production credentials on a developer machine.
