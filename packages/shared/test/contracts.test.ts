import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  errorCodeSchema,
  apiErrorSchema,
  accountRoleSchema,
  emailSchema,
  passwordSchema,
  MIN_PASSWORD_LENGTH,
  paginationQuerySchema,
  paginatedResponseSchema,
} from '../src/index.js';

it('accepts the public error codes and rejects unknown codes', () => {
  for (const code of [
    'VALIDATION_ERROR',
    'UNAUTHENTICATED',
    'FORBIDDEN',
    'NOT_FOUND',
    'RATE_LIMITED',
    'CONFLICT',
    'INTERNAL_ERROR',
  ]) {
    expect(errorCodeSchema.parse(code)).toBe(code);
  }
  expect(errorCodeSchema.safeParse('OTHER').success).toBe(false);
});

it('requires a code and a message and permits optional JSON details', () => {
  const error = { code: 'VALIDATION_ERROR', message: 'Invalid input' };
  expect(apiErrorSchema.parse(error)).toEqual(error);
  const detailed = { ...error, details: { field: 'email' } };
  expect(apiErrorSchema.parse(detailed)).toEqual(detailed);
  for (const invalid of [
    { code: error.code },
    { ...error, message: '' },
    { ...error, code: 'OTHER' },
  ]) {
    expect(apiErrorSchema.safeParse(invalid).success).toBe(false);
  }
});

it('accepts only Phase 0 account roles', () => {
  for (const role of ['admin', 'member'])
    expect(accountRoleSchema.parse(role)).toBe(role);
  expect(accountRoleSchema.safeParse('user').success).toBe(false);
});

it('normalizes email before validating it', () => {
  expect(emailSchema.parse('  Me@Example.COM ')).toBe('me@example.com');
  expect(emailSchema.safeParse('not an email').success).toBe(false);
});

it('enforces the password minimum without trimming the password', () => {
  expect(MIN_PASSWORD_LENGTH).toBe(12);
  const password = 'a'.repeat(11) + ' ';
  expect(passwordSchema.parse(password)).toBe(password);
  expect(passwordSchema.safeParse(password.slice(0, -1)).success).toBe(false);
});

it('defaults pagination and accepts bounded URL limits and opaque cursors', () => {
  expect(paginationQuerySchema.parse({})).toEqual({ limit: 25 });
  for (const limit of ['1', 100]) {
    expect(paginationQuerySchema.parse({ cursor: 'page-2', limit })).toEqual({
      cursor: 'page-2',
      limit: Number(limit),
    });
  }
  for (const limit of [0, '101', '1.5', '', true, null, ['2']]) {
    expect(paginationQuerySchema.safeParse({ limit }).success).toBe(false);
  }
  expect(paginationQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
});

it('validates page items and requires a cursor or explicit end of list', () => {
  const page = paginatedResponseSchema(z.number());
  for (const nextCursor of ['page-2', null]) {
    expect(page.parse({ items: [1], nextCursor })).toEqual({
      items: [1],
      nextCursor,
    });
  }
  for (const invalid of [
    { items: ['wrong'], nextCursor: null },
    { items: [] },
    { items: [], nextCursor: '' },
  ]) {
    expect(page.safeParse(invalid).success).toBe(false);
  }
});
