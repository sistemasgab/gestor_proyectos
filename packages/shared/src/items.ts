import { z } from 'zod';
import { authUserIdSchema, domainIdSchema } from './access.js';
import { columnValueSchemas, noNul } from './columns.js';
import { archivedListQuerySchema, itemSchema } from './structure.js';

const value = z.union([
  columnValueSchemas.long_text,
  columnValueSchemas.status,
  columnValueSchemas.people,
  columnValueSchemas.dropdown,
  columnValueSchemas.date,
  columnValueSchemas.number,
]);
// Postgres text cannot hold NUL bytes; reject them as input errors, not 500s.
const searchText = z
  .string()
  .max(200)
  .refine(noNul, 'NUL characters are not allowed');
const optionId = z
  .string()
  .min(1)
  .refine(noNul, 'NUL characters are not allowed');
export const setColumnValueSchema = z.strictObject({ value: value.nullable() });
export const storedColumnValueSchema = z.object({
  itemId: domainIdSchema,
  columnId: domainIdSchema,
  value,
  updatedById: authUserIdSchema.nullable(),
  updatedAt: z.iso.datetime(),
});
export const itemWithValuesSchema = itemSchema.extend({
  values: z.record(domainIdSchema, value),
});
const clause = z.strictObject({ columnId: domainIdSchema });
export const itemFiltersSchema = z
  .array(
    z.discriminatedUnion('op', [
      clause.extend({ op: z.enum(['is_empty', 'is_not_empty']) }),
      clause.extend({ op: z.literal('contains'), value: searchText }),
      clause.extend({
        op: z.literal('any_of'),
        // Bounded like people values so one clause cannot fan out unboundedly.
        // Option, label and user ids have no search-text length cap.
        value: z.array(optionId).min(1).max(50),
      }),
      clause.extend({
        op: z.enum(['on', 'before', 'after']),
        value: z.iso.date(),
      }),
      clause.extend({ op: z.enum(['eq', 'lt', 'gt']), value: z.number() }),
    ]),
  )
  .max(10);
export type ItemFilter = z.infer<typeof itemFiltersSchema>[number];
export const itemQueryFields = archivedListQuerySchema.extend({
  groupId: domainIdSchema.optional(),
  q: searchText.optional(),
  filter: z
    .string()
    .transform((s, ctx) => {
      try {
        return JSON.parse(s) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid filter JSON' });
        return z.NEVER;
      }
    })
    .pipe(itemFiltersSchema)
    .optional(),
});
