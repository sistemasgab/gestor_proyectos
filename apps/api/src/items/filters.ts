import type { ColumnType, ItemFilter } from '@gab/shared';
import { AppError } from '../errors.js';

export function substringPattern(value: string) {
  return '%' + value.replace(/[\\%_]/g, '\\$&') + '%';
}

type Column = { id: string; type: ColumnType };
const invalid = (message: string) =>
  new AppError('VALIDATION_ERROR', 400, message);

export function translateFilters(
  columns: Column[],
  filters: ItemFilter[],
  actorId: string,
) {
  const params: string[] = [];
  const bind = (value: string) => '$' + params.push(value);
  const clauses = filters.map((filter) => {
    const column = columns.find((c) => c.id === filter.columnId.toLowerCase());
    if (!column) throw invalid('Unknown or archived filter column');
    const id = bind(column.id);
    const type = column.type;
    const exists = (test: string) =>
      `EXISTS (SELECT 1 FROM "ColumnValue" v WHERE v."itemId" = i.id AND v."columnId" = ${id}::uuid AND ${test})`;
    if (type === 'files') throw invalid('File filters are not supported');
    switch (filter.op) {
      case 'is_empty':
      case 'is_not_empty': {
        const nonempty =
          type === 'text' || type === 'long_text'
            ? `v.value <> '""'::jsonb`
            : type === 'dropdown'
              ? `v.value->'optionIds' <> '[]'::jsonb`
              : type === 'people'
                ? `v.value->'userIds' <> '[]'::jsonb`
                : 'TRUE';
        return (filter.op === 'is_empty' ? 'NOT ' : '') + exists(nonempty);
      }
      case 'contains':
        if (type === 'text' || type === 'long_text')
          return exists(
            `(v.value #>> '{}') ILIKE ${bind(substringPattern(filter.value))}`,
          );
        break;
      case 'any_of': {
        if (type !== 'people' && type !== 'dropdown' && type !== 'status')
          break;
        const patterns = filter.value.map((id) =>
          type === 'people'
            ? { userIds: [id === 'me' ? actorId : id] }
            : type === 'dropdown'
              ? { optionIds: [id] }
              : { labelId: id },
        );
        return exists(
          `EXISTS (SELECT 1 FROM jsonb_array_elements(${bind(JSON.stringify(patterns))}::jsonb) AS p(pattern) WHERE v.value @> p.pattern)`,
        );
      }
      case 'on':
      case 'before':
      case 'after':
        if (type === 'date') {
          const op = { on: '=', before: '<', after: '>' }[filter.op];
          return exists(
            `(v.value->>'date') COLLATE "C" ${op} ${bind(filter.value)}`,
          );
        }
        break;
      case 'eq':
      case 'lt':
      case 'gt':
        if (type === 'number') {
          const op = { eq: '=', lt: '<', gt: '>' }[filter.op];
          return exists(
            `(v.value->'number') ${op} ${bind(String(filter.value))}::jsonb`,
          );
        }
    }
    throw invalid('Unsupported operator for column type');
  });
  return { sql: clauses.join(' AND '), params };
}
