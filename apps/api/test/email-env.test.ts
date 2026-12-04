import { expect, it } from 'vitest';
import { readEnv } from '../src/env.js';

it.each([
  [{ EMAIL_TRANSPORT: 'resend' }, 'RESEND_API_KEY'],
  [{ EMAIL_TRANSPORT: 'smtp', SMTP_PORT: '1025' }, 'SMTP_HOST'],
  [{ EMAIL_TRANSPORT: 'smtp', SMTP_HOST: 'mailpit' }, 'SMTP_PORT'],
  [
    { EMAIL_TRANSPORT: 'resend', RESEND_API_KEY: 'mock', NODE_ENV: 'test' },
    'EMAIL_TRANSPORT',
  ],
  [{ EMAIL_FROM: 'not an address' }, 'EMAIL_FROM'],
] as const)('rejects invalid email configuration (%s)', (source, field) => {
  expect(() => readEnv(source)).toThrow(field);
});

it('parses settings for injected apps without constructing live auth', () => {
  expect(readEnv({ NODE_ENV: 'production' })).toMatchObject({
    EMAIL_FROM: 'no-reply@agricolagab.com',
  });
});
