import { getPrismaClient } from '@gab/db';
import { emailSchema, passwordSchema } from '@gab/shared';
import { hashPassword } from 'better-auth/crypto';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

if (!['development', 'test'].includes(process.env.NODE_ENV ?? 'development'))
  throw Error('Admin seeding is local-only');
const input = z
  .object({
    ADMIN_EMAIL: emailSchema,
    ADMIN_NAME: z.string().trim().min(1),
    ADMIN_PASSWORD: passwordSchema,
  })
  .safeParse(process.env);
if (!input.success)
  throw Error('Provide a valid ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD');
const {
  ADMIN_EMAIL: email,
  ADMIN_PASSWORD: password,
  ADMIN_NAME: name,
} = input.data;
const db = getPrismaClient();
try {
  const existing = await db.user.findUnique({ where: { email } });
  if (existing && (existing.role !== 'admin' || !existing.emailVerified))
    throw Error('Refusing to take over an existing identity');
  if (!existing) {
    const id = randomUUID();
    await db.user.create({
      data: {
        id,
        email,
        name,
        role: 'admin',
        emailVerified: true,
        accounts: {
          create: {
            id: randomUUID(),
            providerId: 'credential',
            accountId: id,
            password: await hashPassword(password),
          },
        },
      },
    });
  }
  console.info('Admin is provisioned.');
} finally {
  await db.$disconnect();
}
