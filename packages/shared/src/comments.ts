import { z } from 'zod';
import { authUserIdSchema, domainIdSchema } from './access.js';
import { noNul } from './columns.js';

export const commentBodySchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1)
    .max(10000)
    .refine(noNul, 'NUL characters are not allowed'),
});
export const commentSchema = commentBodySchema.extend({
  id: domainIdSchema,
  itemId: domainIdSchema,
  authorId: authUserIdSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const entry = z.object({
  id: domainIdSchema,
  actorId: authUserIdSchema,
  entityType: z.literal('item'),
  entityId: domainIdSchema,
  createdAt: z.iso.datetime(),
});
export const activityEntrySchema = z.discriminatedUnion('action', [
  entry.extend({
    // Renames omit the old and new titles: a corrected name must not linger.
    action: z.enum([
      'item.created',
      'item.renamed',
      'item.archived',
      'item.restored',
    ]),
    metadata: z.null(),
  }),
  entry.extend({
    action: z.literal('item.moved'),
    metadata: z.strictObject({
      fromGroupId: domainIdSchema,
      toGroupId: domainIdSchema,
    }),
  }),
  entry.extend({
    action: z.enum(['item.value_set', 'item.value_cleared']),
    metadata: z.strictObject({ columnId: domainIdSchema }),
  }),
  entry.extend({
    action: z.literal('comment.created'),
    metadata: z.strictObject({ commentId: domainIdSchema }),
  }),
  // File names are content: only the file id is recorded.
  entry.extend({
    action: z.enum(['file.added', 'file.removed']),
    metadata: z.strictObject({ fileId: domainIdSchema }),
  }),
]);
type EventFields<T> = T extends { action: infer A; metadata: infer M }
  ? { action: A; metadata: M }
  : never;
export type ItemEvent = EventFields<z.infer<typeof activityEntrySchema>>;
