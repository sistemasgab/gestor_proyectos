import { z } from 'zod';
import {
  boardRoleSchema,
  boardVisibilitySchema,
  workspaceRoleSchema,
} from './columns.js';

export const boardActionSchema = z.enum([
  'board.view',
  'board.update',
  'board.archive',
  'board.members.manage',
  'column.write',
  'group.write',
  'item.write',
  'value.write',
  'comment.write',
  'file.write',
]);
export type BoardAction = z.infer<typeof boardActionSchema>;
export type BoardRole = z.infer<typeof boardRoleSchema>;
export const boardCapabilities: Record<BoardRole, readonly BoardAction[]> = {
  owner: boardActionSchema.options,
  editor: [
    'board.view',
    'group.write',
    'item.write',
    'value.write',
    'comment.write',
    'file.write',
  ],
  commenter: ['board.view', 'comment.write'],
  viewer: ['board.view'],
};

export const domainIdSchema = z.uuid();
export const authUserIdSchema = z.union([
  z.string().regex(/^[A-Za-z0-9]{32}$/),
  z.uuid(),
]);
const name = z.string().trim().min(1).max(255);
const description = z.string().max(10000).nullable();
const timestamps = { createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() };
const resource = {
  id: domainIdSchema,
  name,
  ...timestamps,
  archivedAt: z.iso.datetime().nullable(),
};
export const workspaceSchema = z.object(resource);
export const boardSchema = z.object({
  ...resource,
  workspaceId: domainIdSchema,
  ownerId: authUserIdSchema,
  description,
  visibility: boardVisibilitySchema,
});
export const boardDetailSchema = boardSchema.extend({
  role: boardRoleSchema,
  capabilities: z.array(boardActionSchema),
  // Effective archive state: the board or its workspace is archived.
  archived: z.boolean(),
});
export const createWorkspaceSchema = z.strictObject({ name });
const notEmpty = (value: object) => Object.keys(value).length > 0;
export const updateWorkspaceSchema = z
  .strictObject({ name, archived: z.boolean() })
  .partial()
  .refine(notEmpty, 'Provide a change');
export const createBoardSchema = z.strictObject({
  workspaceId: domainIdSchema,
  name,
  description: description.optional(),
  visibility: boardVisibilitySchema.default('private'),
});
export const updateBoardSchema = z
  .strictObject({
    name,
    description,
    visibility: boardVisibilitySchema,
    archived: z.boolean(),
  })
  .partial()
  .refine(notEmpty, 'Provide a change');
export const workspaceMemberRoleSchema = z.strictObject({
  role: workspaceRoleSchema,
});
export const boardMemberRoleSchema = z.strictObject({ role: boardRoleSchema });
export const addWorkspaceMemberSchema = workspaceMemberRoleSchema.extend({
  userId: authUserIdSchema,
});
export const addBoardMemberSchema = boardMemberRoleSchema.extend({
  userId: authUserIdSchema,
});
export const workspaceMemberSchema = addWorkspaceMemberSchema.extend({
  workspaceId: domainIdSchema,
  ...timestamps,
});
export const boardMemberSchema = addBoardMemberSchema.extend({
  boardId: domainIdSchema,
  ...timestamps,
});
// A user who can view a board, for people pickers; never exposes email or role.
export const boardPersonSchema = z.object({
  id: authUserIdSchema,
  name: z.string(),
});
