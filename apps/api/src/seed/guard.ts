import { emailSchema, passwordSchema } from '@gab/shared';
import { z } from 'zod';

// Fictitious and only meant for a local database.
export const DEFAULT_SEED_PASSWORD = 'gab-local-demo-password';

const seedEnv = z.object({
  SEED_ADMIN_EMAIL: emailSchema.default('laura.mendez@example.test'),
  SEED_MEMBER_EMAIL: emailSchema.default('carlos.ruiz@example.test'),
  SEED_RECOVERY_EMAIL: emailSchema.default('soporte@example.test'),
  SEED_PASSWORD: passwordSchema.optional(),
});

// Fails closed: the environment must say it is local, the database must be on
// the loopback address unless SEED_ALLOW_REMOTE_DB=true, and a forced remote
// database needs its own password rather than the documented default.
export function seedConfig(env: Record<string, string | undefined>) {
  if (!env.NODE_ENV)
    throw Error(
      'Set NODE_ENV=development (or test) to seed; demo seeding is local-only',
    );
  if (!['development', 'test'].includes(env.NODE_ENV))
    throw Error('Demo seeding is local-only');
  if (!env.DATABASE_URL) throw Error('DATABASE_URL is required');
  let host: string;
  try {
    host = new URL(env.DATABASE_URL).hostname;
  } catch {
    throw Error('DATABASE_URL is not a valid URL');
  }
  const remote = host !== '127.0.0.1';
  if (remote && env.SEED_ALLOW_REMOTE_DB !== 'true')
    throw Error(
      'Refusing to seed a database outside 127.0.0.1 (set SEED_ALLOW_REMOTE_DB=true to force)',
    );
  const input = seedEnv.safeParse(env);
  if (!input.success)
    throw Error('Provide valid SEED_* emails and a SEED_PASSWORD (12+ chars)');
  const { SEED_PASSWORD: password } = input.data;
  if (remote && (!password || password === DEFAULT_SEED_PASSWORD))
    throw Error(
      'A database outside 127.0.0.1 needs an explicit SEED_PASSWORD other than the default',
    );
  return {
    adminEmail: input.data.SEED_ADMIN_EMAIL,
    memberEmail: input.data.SEED_MEMBER_EMAIL,
    recoveryEmail: input.data.SEED_RECOVERY_EMAIL,
    password: password ?? DEFAULT_SEED_PASSWORD,
  };
}
