import { z } from 'zod';
import { authUserIdSchema, domainIdSchema } from './access.js';
import { notificationTypeSchema } from './columns.js';

export const notificationSchema = z.object({
  id: domainIdSchema,
  type: notificationTypeSchema,
  actorId: authUserIdSchema.nullable(),
  itemId: domainIdSchema,
  commentId: domainIdSchema.nullable(),
  boardId: domainIdSchema,
  itemName: z.string(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export const notificationReadSchema = z.strictObject({ read: z.boolean() });
export const notificationPreferencesSchema = z.strictObject({
  notificationEmails: z.boolean(),
});
export const unreadCountSchema = z.object({ count: z.int().nonnegative() });
