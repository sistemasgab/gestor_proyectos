import { z } from 'zod';
import { authUserIdSchema, domainIdSchema, workspaceSchema } from './access.js';
import { columnSettingsSchemas, columnTypeSchema } from './columns.js';

const name = workspaceSchema.shape.name;
const color = z.string().trim().min(1).max(255).nullable();
const settings = z.record(z.string(), z.json());
const positioned = workspaceSchema.omit({ name: true }).extend({
  boardId: domainIdSchema,
  position: z.string().min(1),
});

export const groupSchema = positioned.extend({ name, color });
export const itemSchema = positioned.extend({
  name,
  groupId: domainIdSchema,
  parentId: domainIdSchema.nullable(),
  createdById: authUserIdSchema,
});
export const columnSchema = positioned.extend({
  title: name,
  type: columnTypeSchema,
  settings,
});
export const placementSchema = z.strictObject({
  afterId: domainIdSchema.nullish(),
  beforeId: domainIdSchema.nullish(),
});
const placement = placementSchema.optional();
export const archivedListQuerySchema = z.object({
  archived: z.enum(['true', 'false']).optional(),
});
const archived = z.boolean();
const notEmpty = (value: object) => Object.keys(value).length > 0;

export const createGroupSchema = z.strictObject({
  name,
  color: color.optional(),
  placement,
});
export const updateGroupSchema = createGroupSchema
  .extend({ archived })
  .partial()
  .refine(notEmpty, 'Provide a change');
export const createItemSchema = z.strictObject({
  name,
  groupId: domainIdSchema,
  placement,
});
export const updateItemSchema = createItemSchema
  .extend({ archived })
  .partial()
  .refine(notEmpty, 'Provide a change');

const columnFields = { title: name, placement };
export const createColumnSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...columnFields,
    type: z.enum(['text', 'long_text', 'date', 'people', 'files']),
    settings: columnSettingsSchemas.text.default({}),
  }),
  z.strictObject({
    ...columnFields,
    type: z.literal('number'),
    settings: columnSettingsSchemas.number.default({}),
  }),
  z.strictObject({
    ...columnFields,
    type: z.literal('status'),
    settings: columnSettingsSchemas.status,
  }),
  z.strictObject({
    ...columnFields,
    type: z.literal('dropdown'),
    settings: columnSettingsSchemas.dropdown,
  }),
]);
export const updateColumnSchema = z
  .strictObject({ ...columnFields, settings, archived })
  .partial()
  .refine(notEmpty, 'Provide a change');
