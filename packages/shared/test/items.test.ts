import { expect, it } from 'vitest';
import { itemListQuerySchema, setColumnValueSchema } from '../src/index.js';
const columnId = 'c3a2da82-c132-4a84-a07f-88cbf64bfd96';
it('decodes filters and validates their operator-specific arguments', () => {
  const f = { columnId, op: 'on', value: '2026-12-05' };
  expect(
    itemListQuerySchema.parse({ filter: JSON.stringify([f]) }).filter,
  ).toEqual([f]);
  for (const input of [
    '{}',
    '[',
    JSON.stringify(Array(11).fill(f)),
    JSON.stringify([{ ...f, value: 'yesterday' }]),
    JSON.stringify([{ columnId, op: 'gt' }]),
    JSON.stringify([{ ...f, op: 'is_empty' }]),
  ])
    expect(itemListQuerySchema.safeParse({ filter: input }).success).toBe(
      false,
    );
});
it('requires a value and permits explicit clearing', () => {
  expect(setColumnValueSchema.safeParse({}).success).toBe(false);
  expect(setColumnValueSchema.parse({ value: null })).toEqual({ value: null });
});
