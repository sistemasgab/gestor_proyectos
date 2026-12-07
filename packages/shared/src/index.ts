import { domainIdSchema } from './access.js';
import { z } from 'zod';

export const errorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'CONFLICT',
  'LAST_BOARD_OWNER',
  'IDEMPOTENCY_KEY_REUSED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const apiErrorSchema = z.object({
  code: errorCodeSchema,
  message: z.string().min(1),
  details: z.json().optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

// Optional on selected POST creates; a retry with the same key replays the first response.
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const idempotencyKeySchema = z
  .string()
  .regex(/^[\x21-\x7e]{1,255}$/, 'Use 1-255 visible ASCII characters');

export const accountRoleSchema = z.enum(['admin', 'member']);
export type AccountRole = z.infer<typeof accountRoleSchema>;

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email());
export type Email = z.infer<typeof emailSchema>;

// Pending policy decision #5: minimum length for newly set passwords.
export const MIN_PASSWORD_LENGTH = 12;
export const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH);
export type Password = z.infer<typeof passwordSchema>;

const cursor = z.string().min(1).max(2048);
export const paginationQuerySchema = z.object({
  cursor: cursor.optional(),
  limit: z
    .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
    .pipe(z.int().min(1).max(100))
    .default(25),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export function paginatedResponseSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: cursor.nullable() });
}
export type PaginatedResponse<T extends z.ZodType> = z.infer<
  ReturnType<typeof paginatedResponseSchema<T>>
>;

export const resetLinkResponseSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  expiresAt: z.iso.datetime(),
});
export type ResetLinkResponse = z.infer<typeof resetLinkResponseSchema>;
export * from './columns.js';
export * from './access.js';
export const boardListQuerySchema = paginationQuerySchema.extend({
  workspaceId: domainIdSchema,
});
export * from './structure.js';
export * from './items.js';
import { itemQueryFields, itemWithValuesSchema } from './items.js';
export const itemListQuerySchema = paginationQuerySchema.extend(
  itemQueryFields.shape,
);
export const itemPageSchema = paginatedResponseSchema(itemWithValuesSchema);
export * from './comments.js';
import { commentSchema, activityEntrySchema } from './comments.js';
export const commentPageSchema = paginatedResponseSchema(commentSchema);
export const activityPageSchema = paginatedResponseSchema(activityEntrySchema);
export * from './notifications.js';
import { notificationSchema } from './notifications.js';
export const notificationPageSchema =
  paginatedResponseSchema(notificationSchema);
export const notificationQuerySchema = paginationQuerySchema.extend({
  unread: z.enum(['true', 'false']).optional(),
});
export * from './files.js';
import { fileSchema } from './files.js';
export const filePageSchema = paginatedResponseSchema(fileSchema);
