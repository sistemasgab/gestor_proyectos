import { expect, it } from 'vitest';
import {
  notificationReadSchema,
  notificationPreferencesSchema,
  notificationQuerySchema,
} from '../src/index.js';

it('requires explicit booleans and rejects extra preference or read fields', () => {
  for (const [schema, key] of [
    [notificationReadSchema, 'read'],
    [notificationPreferencesSchema, 'notificationEmails'],
  ] as const) {
    expect(schema.safeParse({ [key]: false }).success).toBe(true);
    for (const input of [
      {},
      { [key]: 'false' },
      { [key]: true, userId: 'other' },
    ])
      expect(schema.safeParse(input).success).toBe(false);
  }
});
it('validates unread as an explicit query flag', () => {
  expect(notificationQuerySchema.safeParse({ unread: 'true' }).success).toBe(
    true,
  );
  expect(
    notificationQuerySchema.safeParse({ unread: 'anything' }).success,
  ).toBe(false);
});
