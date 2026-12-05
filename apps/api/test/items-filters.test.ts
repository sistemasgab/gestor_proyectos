import { expect, it } from 'vitest';
import { translateFilters } from '../src/items/filters.js';

const id = 'c3a2da82-c132-4a84-a07f-88cbf64bfd96';
it('binds column ids and literal substring patterns separately from SQL', () => {
  const input = "50%_\\quoted'";
  const { sql, params } = translateFilters(
    [{ id, type: 'text' }],
    [{ columnId: id, op: 'contains', value: input }],
    'actor',
  );
  expect(sql).not.toContain(input);
  expect(sql).not.toContain(id);
  expect(params).toEqual([id, "%50\\%\\_\\\\quoted'%"]);
});
it('resolves me only in a people filter', () => {
  const filter = [{ columnId: id, op: 'any_of' as const, value: ['me'] }];
  for (const type of ['people', 'dropdown'] as const) {
    const { params } = translateFilters([{ id, type }], filter, 'actor');
    expect(JSON.stringify(params)).toContain(
      type === 'people' ? 'actor' : 'me',
    );
  }
});
