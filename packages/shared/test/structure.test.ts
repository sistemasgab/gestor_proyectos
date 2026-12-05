import { expect, it } from 'vitest';
import {
  createColumnSchema,
  createGroupSchema,
  createItemSchema,
  placementSchema,
  updateColumnSchema,
  updateGroupSchema,
  updateItemSchema,
} from '../src/structure.js';

it('only accepts neighbor IDs for client-controlled placement', () => {
  expect(placementSchema.parse({ beforeId: null })).toEqual({ beforeId: null });
  expect(placementSchema.safeParse({ afterId: 'a0' }).success).toBe(false);
  expect(
    createGroupSchema.safeParse({ name: 'Group', position: 'a0' }).success,
  ).toBe(false);
  expect(createItemSchema.safeParse({ name: 'Task' }).success).toBe(false);
});
it('requires an actual patch and rejects immutable fields', () => {
  for (const schema of [
    updateItemSchema,
    updateGroupSchema,
    updateColumnSchema,
  ]) {
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ archived: false }).success).toBe(true);
    expect(schema.safeParse({ boardId: 'other' }).success).toBe(false);
  }
  expect(updateColumnSchema.safeParse({ type: 'text' }).success).toBe(false);
});
it('validates settings for the declared column type including its defaults', () => {
  expect(
    createColumnSchema.parse({ title: 'Text', type: 'text' }).settings,
  ).toEqual({});
  expect(
    createColumnSchema.safeParse({ title: 'State', type: 'status' }).success,
  ).toBe(false);
  expect(
    createColumnSchema.safeParse({
      title: 'State',
      type: 'status',
      settings: { labels: [] },
    }).success,
  ).toBe(false);
  expect(
    createColumnSchema.safeParse({
      title: 'Pick',
      type: 'dropdown',
      settings: { options: [] },
    }).success,
  ).toBe(true);
});
