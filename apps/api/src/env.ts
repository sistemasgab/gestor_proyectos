import { z } from 'zod';

const origin = z
  .httpUrl()
  .refine(
    (value) => URL.parse(value)?.origin === value,
    'Expected an exact HTTP(S) origin without a path',
  );
const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  SENTRY_DSN: z.httpUrl().optional(),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  TRUSTED_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value.trim() ? value.split(',').map((item) => item.trim()) : [],
    )
    .pipe(z.array(origin)),
});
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
