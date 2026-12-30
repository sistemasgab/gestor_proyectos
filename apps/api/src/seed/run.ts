import { getPrismaClient } from '@gab/db';
import { emailSchema, passwordSchema } from '@gab/shared';
import { z } from 'zod';
import { DEMO_BOARD, seedDemo } from './demo.js';

// Local-only: refuse production and any database not on the loopback address,
// unless SEED_ALLOW_REMOTE_DB=true says otherwise on purpose.
if (!['development', 'test'].includes(process.env.NODE_ENV ?? 'development'))
  throw Error('Demo seeding is local-only');
const host = new URL(process.env.DATABASE_URL ?? 'postgresql://-').hostname;
if (host !== '127.0.0.1' && process.env.SEED_ALLOW_REMOTE_DB !== 'true')
  throw Error(
    'Refusing to seed a database outside 127.0.0.1 (set SEED_ALLOW_REMOTE_DB=true to force)',
  );

// Defaults are fictitious and only meant for a local database.
const input = z
  .object({
    SEED_ADMIN_EMAIL: emailSchema.default('laura.mendez@example.test'),
    SEED_MEMBER_EMAIL: emailSchema.default('carlos.ruiz@example.test'),
    SEED_RECOVERY_EMAIL: emailSchema.default('soporte@example.test'),
    SEED_PASSWORD: passwordSchema.default('gab-local-demo-password'),
  })
  .safeParse(process.env);
if (!input.success)
  throw Error('Provide valid SEED_* emails and a SEED_PASSWORD (12+ chars)');
const env = input.data;
const user = (email: string, name: string) => ({
  email,
  name,
  password: env.SEED_PASSWORD,
});
const db = getPrismaClient();
try {
  await seedDemo(db, {
    admin: user(env.SEED_ADMIN_EMAIL, 'Laura Méndez'),
    member: user(env.SEED_MEMBER_EMAIL, 'Carlos Ruiz'),
    recovery: user(env.SEED_RECOVERY_EMAIL, 'Mesa de ayuda'),
  });
  console.info(`Reference board "${DEMO_BOARD}" is provisioned.`);
} finally {
  await db.$disconnect();
}
