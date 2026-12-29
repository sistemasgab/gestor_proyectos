import type { ReactNode } from 'react';
import type { z } from 'zod';
import {
  columnSettingsSchemas,
  columnValueSchemas,
  type columnSchema,
  type ColumnType,
} from '@gab/shared';
import { FileCount } from './files';

export type Column = z.output<typeof columnSchema>;
export const EMPTY = '—';
export const UNKNOWN_PERSON = 'Usuario sin acceso';

// Settings and values come from JSONB; anything that does not match the
// column type renders as empty instead of breaking the table.
function parse<T extends ColumnType>(
  schemas: Record<ColumnType, z.ZodType>,
  type: T,
  input: unknown,
) {
  const result = schemas[type].safeParse(input);
  return result.success ? result.data : undefined;
}
export const settingsOf = <T extends ColumnType>(column: Column, type: T) =>
  parse(columnSettingsSchemas, type, column.settings) as
    z.output<(typeof columnSettingsSchemas)[T]> | undefined;
export const valueOf = <T extends ColumnType>(type: T, value: unknown) =>
  parse(columnValueSchemas, type, value) as
    z.output<(typeof columnValueSchemas)[T]> | undefined;

// A date-only value is a calendar day: format it in UTC so no timezone shifts it.
const dateFormat = new Intl.DateTimeFormat('es', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});
export function formatDate(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return dateFormat.format(new Date(Date.UTC(year!, month! - 1, day)));
}
export function formatNumber(
  number: number,
  { decimals, unit }: { decimals?: number; unit?: string } = {},
) {
  const text = new Intl.NumberFormat(
    'es',
    decimals === undefined
      ? {}
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals },
  ).format(number);
  return unit ? text + ' ' + unit : text;
}
const list = (parts: string[]) => (parts.length ? parts.join(', ') : EMPTY);

export function CellValue({
  column,
  value,
  people,
  itemId,
}: {
  column: Column;
  value: unknown;
  people: ReadonlyMap<string, string>;
  // Files live outside column values: a files column needs its item to count them.
  itemId?: string;
}): ReactNode {
  switch (column.type) {
    case 'text': {
      const text = valueOf('text', value);
      return text || EMPTY;
    }
    case 'long_text': {
      const text = valueOf('long_text', value);
      return text ? (
        <span className="clip" title={text}>
          {text}
        </span>
      ) : (
        EMPTY
      );
    }
    case 'status': {
      const labelId = valueOf('status', value)?.labelId;
      const label = settingsOf(column, 'status')?.labels.find(
        (l) => l.id === labelId,
      );
      return label ? (
        <span className="chip">
          <span
            className="swatch"
            aria-hidden="true"
            style={{ background: label.color }}
          />
          {label.name}
        </span>
      ) : (
        EMPTY
      );
    }
    case 'people':
      return list(
        (valueOf('people', value)?.userIds ?? []).map(
          (id) => people.get(id) ?? UNKNOWN_PERSON,
        ),
      );
    case 'date': {
      const date = valueOf('date', value)?.date;
      return date ? formatDate(date) : EMPTY;
    }
    case 'number': {
      const number = valueOf('number', value)?.number;
      return number === undefined
        ? EMPTY
        : formatNumber(number, settingsOf(column, 'number'));
    }
    case 'dropdown': {
      const options = settingsOf(column, 'dropdown')?.options ?? [];
      return list(
        (valueOf('dropdown', value)?.optionIds ?? []).flatMap((id) => {
          const option = options.find((o) => o.id === id);
          return option ? [option.label] : [];
        }),
      );
    }
    case 'files':
      return itemId ? (
        <FileCount itemId={itemId} columnId={column.id} empty={EMPTY} />
      ) : (
        EMPTY
      );
  }
}
