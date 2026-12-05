import { expect, it } from 'vitest';
import {
  activityEntrySchema,
  commentBodySchema,
  commentSchema,
} from '../src/index.js';

it('trims comment bodies and rejects invalid or additional fields', () => {
  expect(commentBodySchema.parse({ body: ' text ' })).toEqual({ body: 'text' });
  expect(commentBodySchema.safeParse({ body: 'x'.repeat(10000) }).success).toBe(
    true,
  );
  for (const data of [
    { body: ' ' },
    { body: 'x\0' },
    { body: 'x'.repeat(10001) },
    { body: 'x', authorId: 'other' },
  ])
    expect(commentBodySchema.safeParse(data).success).toBe(false);
});

it('validates comment resources and action-specific metadata without leaking value contents', () => {
  const id = '10000000-0000-4000-8000-000000000001',
    createdAt = '2026-01-01T00:00:00.000Z';
  const comment = {
    id,
    itemId: id,
    authorId: id,
    body: 'Note',
    createdAt,
    updatedAt: createdAt,
  };
  expect(commentSchema.parse(comment)).toEqual(comment);
  expect(commentSchema.safeParse({ ...comment, authorId: null }).success).toBe(
    false,
  );
  const event = {
    id,
    actorId: id,
    entityId: id,
    entityType: 'item',
    createdAt,
    action: 'item.value_set',
    metadata: { columnId: id },
  };
  expect(activityEntrySchema.parse(event)).toEqual(event);
  expect(
    activityEntrySchema.safeParse({
      ...event,
      metadata: { columnId: id, value: 'private' },
    }).success,
  ).toBe(false);
});
