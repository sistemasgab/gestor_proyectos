import { z } from 'zod';
import { authUserIdSchema, domainIdSchema } from './access.js';
import { ALLOWED_FILE_MIME_TYPES, MAX_FILE_SIZE_BYTES } from './columns.js';

// Names are shown and offered as download names: no path separators or control characters.
export const fileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine(
    // eslint-disable-next-line no-control-regex
    (name) => !/[/\\\u0000-\u001f\u007f]/.test(name),
    'Path separators and control characters are not allowed',
  );
// Each item and each comment holds at most this many files, pending or ready.
export const MAX_FILES_PER_PARENT = 20;
export const fileMimeTypeSchema = z.enum(ALLOWED_FILE_MIME_TYPES);
export const fileSizeSchema = z.int().min(1).max(MAX_FILE_SIZE_BYTES);

const fileFields = {
  name: fileNameSchema,
  mimeType: fileMimeTypeSchema,
  size: fileSizeSchema,
};
// Item attachments may target a files column; comment attachments may not.
export const createFileSchema = z.strictObject({
  ...fileFields,
  columnId: domainIdSchema.optional(),
});
export const createCommentFileSchema = z.strictObject(fileFields);

export const fileStatusSchema = z.enum(['pending', 'ready']);
// Storage location (bucket, key) stays server-side.
export const fileSchema = z.object({
  ...fileFields,
  id: domainIdSchema,
  itemId: domainIdSchema.nullable(),
  columnId: domainIdSchema.nullable(),
  commentId: domainIdSchema.nullable(),
  uploaderId: authUserIdSchema,
  status: fileStatusSchema,
  createdAt: z.iso.datetime(),
});
const signedUrl = z.url({ protocol: /^https?$/ });
export const fileUploadSchema = z.object({
  file: fileSchema,
  upload: z.object({
    url: signedUrl,
    method: z.literal('PUT'),
    headers: z.record(z.string(), z.string()),
    expiresAt: z.iso.datetime(),
  }),
});
export const fileDownloadSchema = z.object({
  url: signedUrl,
  expiresAt: z.iso.datetime(),
});
