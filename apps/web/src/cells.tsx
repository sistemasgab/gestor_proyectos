import type { CSSProperties, ReactNode } from 'react';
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

// Text colors for a fill whose color comes from stored data. They are fixed
// values, not theme tokens: such a fill looks the same in light and dark.
const ON_FILL = ['#fff', '#172a24', '#000'];
const MIN_CONTRAST = 4.5;
// WCAG relative luminance of a hex color; undefined for any other notation.
function luminance(color: string) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return undefined;
  const digits = hex.length === 3 ? [...hex].map((d) => d + d).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(digits.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
// The first of white, ink and black that reaches 4.5:1 on the fill (black
// always does where white does not); undefined when the fill cannot be
// measured, so callers do not paint text on it.
export function readableOn(fill: string) {
  const background = luminance(fill);
  if (background === undefined) return undefined;
  return ON_FILL.find((text) => {
    const foreground = luminance(text)!;
    return (
      (Math.max(background, foreground) + 0.05) /
        (Math.min(background, foreground) + 0.05) >=
      MIN_CONTRAST
    );
  });
}
// Custom properties for an element filled with a stored color.
export function fillStyle(color: string | null | undefined) {
  const ink = color ? readableOn(color) : undefined;
  return ink
    ? ({ '--fill': color, '--fill-ink': ink } as CSSProperties)
    : undefined;
}

// The design palette, for groups and people that carry no color of their own:
// each id always gets the same one.
export const PALETTE = ['#2f6fb7', '#7b4fa6', '#b4610b', '#1f8a5b', '#c0392f'];
export function paletteColor(id: string) {
  let sum = 0;
  for (const char of id) sum += char.charCodeAt(0);
  return PALETTE[sum % PALETTE.length]!;
}
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
// A person's avatar beside their name. The initials are drawn by CSS from
// `data-initials`, so the text around it reads as the name alone.
export function Avatar({ id, name }: { id: string; name?: string }) {
  return (
    <span
      className="person-avatar"
      aria-hidden="true"
      data-initials={name ? initials(name) : '?'}
      style={name ? fillStyle(paletteColor(id)) : undefined}
    />
  );
}
// Avatars a table cell shows before summarizing the rest as "+n".
const MAX_AVATARS = 4;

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
      if (!label) return EMPTY;
      // The board table fills the whole cell with the label color; elsewhere
      // the swatch carries it.
      const fill = fillStyle(label.color);
      return (
        <span
          className={fill ? 'chip status status-filled' : 'chip status'}
          style={fill}
        >
          <span
            className="swatch"
            aria-hidden="true"
            style={{ background: label.color }}
          />
          <span className="status-label">{label.name}</span>
        </span>
      );
    }
    case 'people': {
      const userIds = valueOf('people', value)?.userIds ?? [];
      if (userIds.length === 0) return EMPTY;
      // The names stay in the text, so they read the same everywhere; the
      // board table draws each person as an avatar from `data-initials`.
      return (
        <span
          className="people"
          data-more={
            userIds.length > MAX_AVATARS
              ? '+' + (userIds.length - MAX_AVATARS)
              : undefined
          }
        >
          {userIds.map((id, n) => {
            const name = people.get(id);
            return (
              <span
                key={id}
                className="person"
                title={name ?? UNKNOWN_PERSON}
                data-initials={name ? initials(name) : '?'}
                style={name ? fillStyle(paletteColor(id)) : undefined}
              >
                <span className="person-name">
                  {name ?? UNKNOWN_PERSON}
                  {n < userIds.length - 1 && ', '}
                </span>
              </span>
            );
          })}
        </span>
      );
    }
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
