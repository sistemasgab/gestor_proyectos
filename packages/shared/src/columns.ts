import { z } from 'zod';

export const workspaceRoleSchema = z.enum(['admin', 'member']);
export const boardRoleSchema = z.enum([
  'owner',
  'editor',
  'commenter',
  'viewer',
]);
export const boardVisibilitySchema = z.enum(['private', 'workspace']);
export const notificationTypeSchema = z.enum(['assigned', 'commented']);
export const columnTypeSchema = z.enum([
  'text',
  'long_text',
  'status',
  'people',
  'date',
  'number',
  'dropdown',
  'files',
]);
export type ColumnType = z.infer<typeof columnTypeSchema>;

const id = z.string().min(1);
const emptySettings = z.strictObject({});
// Postgres text and jsonb cannot hold NUL; reject it as an input error.
export const noNul = (value: string) => !value.includes('\0');
const text = (max: number) =>
  z.string().max(max).refine(noNul, 'NUL characters are not allowed');
const unique = (ids: string[]) => new Set(ids).size === ids.length;
const uniqueEntries = (entries: { id: string }[]) =>
  unique(entries.map((entry) => entry.id));
const label = z.strictObject({
  id,
  name: z.string().min(1),
  color: z.string().min(1),
});
const option = z.strictObject({ id, label: z.string().min(1) });

export const columnSettingsSchemas = {
  text: emptySettings,
  long_text: emptySettings,
  status: z.strictObject({
    labels: z.array(label).min(1).refine(uniqueEntries, 'Duplicate label ID'),
  }),
  people: emptySettings,
  date: emptySettings,
  number: z.strictObject({
    decimals: z.int().min(0).max(6).optional(),
    unit: z.string().optional(),
  }),
  dropdown: z.strictObject({
    options: z.array(option).refine(uniqueEntries, 'Duplicate option ID'),
  }),
  files: emptySettings,
} satisfies Record<ColumnType, z.ZodType>;

export const columnValueSchemas = {
  text: text(2000),
  long_text: text(20000),
  status: z.strictObject({ labelId: id }),
  people: z.strictObject({
    userIds: z.array(id).max(50).refine(unique, 'Duplicate user ID'),
  }),
  date: z.strictObject({ date: z.iso.date() }),
  number: z.strictObject({ number: z.number() }),
  dropdown: z.strictObject({
    optionIds: z.array(id).refine(unique, 'Duplicate option ID'),
  }),
  // Files columns have no ColumnValue: attachments live in File with columnId.
  files: z.never(),
} satisfies Record<ColumnType, z.ZodType>;

export type ColumnValue<T extends ColumnType = ColumnType> = z.output<
  (typeof columnValueSchemas)[T]
>;

export function parseColumnValue<T extends ColumnType>(
  type: T,
  settings: unknown,
  input: unknown,
): ColumnValue<T>;
export function parseColumnValue(
  type: ColumnType,
  settings: unknown,
  input: unknown,
): ColumnValue {
  switch (type) {
    case 'status': {
      const { labels } = columnSettingsSchemas.status.parse(settings);
      return columnValueSchemas.status
        .refine(({ labelId }) => labels.some((label) => label.id === labelId), {
          message: 'Unknown label ID',
          path: ['labelId'],
        })
        .parse(input);
    }
    case 'dropdown': {
      const { options } = columnSettingsSchemas.dropdown.parse(settings);
      const allowed = new Set(options.map((option) => option.id));
      return columnValueSchemas.dropdown
        .refine(({ optionIds }) => optionIds.every((id) => allowed.has(id)), {
          message: 'Unknown option ID',
          path: ['optionIds'],
        })
        .parse(input);
    }
    default:
      columnSettingsSchemas[type].parse(settings);
      return columnValueSchemas[type].parse(input);
  }
}

export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;
export const ALLOWED_FILE_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'text/csv',
  'text/plain',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;
