# Database package

Generate the client with `pnpm --filter @gab/db db:generate`. Schema validation and generation do not require credentials or a running database.

| Exported variable | Used by                          | Supabase connection format (placeholders only)                                                                                 |
| ----------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`    | Application: `getPrismaClient()` | `postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=verify-full` |
| `DIRECT_URL`      | Prisma CLI: migrations           | `postgresql://postgres:PASSWORD@db.PROJECT_REF.supabase.co:5432/postgres?sslmode=verify-full`                                  |

Use the host from your project's Connect panel and URL-encode the password. Supply the appropriate trusted CA for certificate verification. The transaction pooler cannot preserve session state; do not use named prepared statements. Never run migrations against the transaction pooler.

From the repository root, run `pnpm --filter @gab/db <command>`:

| Command       | Purpose                                                |
| ------------- | ------------------------------------------------------ |
| `db:validate` | Check the Prisma schema                                |
| `db:generate` | Generate the client consumed by the package build      |
| `db:migrate`  | Create and apply a migration on a development database |
| `db:deploy`   | Apply existing migrations on a deployment database     |

Phase 1 adds workspace and board data alongside the authentication and activity tables. Email OTP uses verification records. When wiring Better Auth, configure the admin plugin's default role as `member` rather than its built-in `user`.
