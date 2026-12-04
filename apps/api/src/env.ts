import { z } from 'zod';

const origin = z
  .url({ protocol: /^https?$/ })
  .refine(
    (value) => URL.parse(value)?.origin === value,
    'Expected an exact HTTP(S) origin without a path',
  );
const emailConfig = z.discriminatedUnion('EMAIL_TRANSPORT', [
  z.object({ EMAIL_TRANSPORT: z.undefined().optional() }),
  z.object({
    EMAIL_TRANSPORT: z.literal('resend'),
    RESEND_API_KEY: z.string().trim().min(1),
  }),
  z.object({
    EMAIL_TRANSPORT: z.literal('smtp'),
    SMTP_HOST: z.string().trim().min(1),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  }),
]);
const schema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'production', 'test'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'])
      .default('info'),
    EMAIL_FROM: z.email().default('no-reply@agricolagab.com'),
    SENTRY_DSN: z.httpUrl().optional(),
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
    BETTER_AUTH_URL: origin.optional(),
    WEB_URL: origin.optional(),
    RESET_LINK_TTL_MINUTES: z.coerce.number().int().min(15).max(30).default(20),
    RESET_LINK_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    AUTH_FRESH_AGE_SECONDS: z.coerce.number().int().positive().default(600),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(99).default(5),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
    TRUSTED_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value.trim() ? value.split(',').map((item) => item.trim()) : [],
      )
      .pipe(z.array(origin)),
  })
  .and(emailConfig)
  .refine(
    (env) => !(env.NODE_ENV === 'test' && env.EMAIL_TRANSPORT === 'resend'),
    { path: ['EMAIL_TRANSPORT'], message: 'Resend is disabled in tests' },
  );
export type Env = z.infer<typeof schema>;
export function readEnv(source: NodeJS.ProcessEnv): Env {
  const result = schema.safeParse(source);
  if (!result.success)
    throw new Error(
      'Invalid environment: ' +
        result.error.issues
          .map((i) => i.path.join('.') + ': ' + i.message)
          .join('; '),
    );
  return result.data;
}
