import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  parseColumnValue,
  ALLOWED_FILE_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
} from '../src/index.js';

const label = { id: 'open', name: 'Open', color: 'blue' };
const option = { id: 'a', label: 'A' };

it.each([
  ['text', {}, 'a'.repeat(2000), 'a'.repeat(2001)],
  ['long_text', {}, 'a'.repeat(20000), 'a'.repeat(20001)],
  ['status', { labels: [label] }, { labelId: 'open' }, { labelId: 'closed' }],
  ['people', {}, { userIds: ['u'] }, { userIds: ['u', 'u'] }],
  ['date', {}, { date: '2024-02-29' }, { date: '2026-02-30' }],
  ['number', { decimals: 6, unit: 'kg' }, { number: 0 }, { number: Infinity }],
  [
    'dropdown',
    { options: [option] },
    { optionIds: ['a'] },
    { optionIds: ['b'] },
  ],
] as const)(
  'validates %s values against their settings',
  (type, settings, valid, invalid) => {
    expect(parseColumnValue(type, settings, valid)).toEqual(valid);
    expect(() => parseColumnValue(type, settings, invalid)).toThrow(z.ZodError);
  },
);

it.each([
  ['status', { labels: [] }, { labelId: 'open' }],
  ['status', { labels: [label, label] }, { labelId: 'open' }],
  ['dropdown', { options: [option, option] }, { optionIds: [] }],
  ['dropdown', { options: [option] }, { optionIds: ['a', 'a'] }],
  ['people', {}, { userIds: Array.from({ length: 51 }, (_, i) => String(i)) }],
  ['number', { decimals: 7 }, { number: 1 }],
  ['text', { unexpected: true }, 'test'],
  ['files', {}, { key: 'object' }],
  ['files', {}, null],
] as const)(
  'rejects invalid %s settings or values',
  (type, settings, input) => {
    expect(() => parseColumnValue(type, settings, input)).toThrow(z.ZodError);
  },
);

it('allows common attachments but excludes SVG', () => {
  expect(MAX_FILE_SIZE_BYTES).toBe(25 * 1024 * 1024);
  expect(ALLOWED_FILE_MIME_TYPES).toContain('application/pdf');
  expect(ALLOWED_FILE_MIME_TYPES).toContain('image/png');
  expect(ALLOWED_FILE_MIME_TYPES).not.toContain('image/svg+xml');
});
