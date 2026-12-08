import * as contracts from '@gab/shared';
import { userIdSchema } from './auth/reset-link.js';
import { apiErrorSchema, resetLinkResponseSchema } from '@gab/shared';
import { z } from 'zod';
import { sessionUserSchema } from './auth.js';

export const healthSchema = z.object({ status: z.literal('ok') });
const schemas = {
  Notification: contracts.notificationSchema,
  NotificationPage: contracts.notificationPageSchema,
  NotificationRead: contracts.notificationReadSchema,
  Preferences: contracts.notificationPreferencesSchema,
  UnreadCount: contracts.unreadCountSchema,
  Workspace: contracts.workspaceSchema,
  WorkspacePage: contracts.paginatedResponseSchema(contracts.workspaceSchema),
  WorkspaceMember: contracts.workspaceMemberSchema,
  WorkspaceMembers: contracts.paginatedResponseSchema(
    contracts.workspaceMemberSchema,
  ),
  Board: contracts.boardSchema,
  BoardDetail: contracts.boardDetailSchema,
  BoardPage: contracts.paginatedResponseSchema(contracts.boardSchema),
  BoardMember: contracts.boardMemberSchema,
  BoardMembers: contracts.paginatedResponseSchema(contracts.boardMemberSchema),
  BoardPeople: contracts.paginatedResponseSchema(contracts.boardPersonSchema),
  CreateWorkspace: contracts.createWorkspaceSchema,
  UpdateWorkspace: contracts.updateWorkspaceSchema,
  AddWorkspaceMember: contracts.addWorkspaceMemberSchema,
  UpdateWorkspaceMember: contracts.workspaceMemberRoleSchema,
  CreateBoard: contracts.createBoardSchema,
  UpdateBoard: contracts.updateBoardSchema,
  AddBoardMember: contracts.addBoardMemberSchema,
  UpdateBoardMember: contracts.boardMemberRoleSchema,
  Group: contracts.groupSchema,
  CreateGroup: contracts.createGroupSchema,
  UpdateGroup: contracts.updateGroupSchema,
  GroupPage: contracts.paginatedResponseSchema(contracts.groupSchema),
  Column: contracts.columnSchema,
  CreateColumn: contracts.createColumnSchema,
  UpdateColumn: contracts.updateColumnSchema,
  ColumnPage: contracts.paginatedResponseSchema(contracts.columnSchema),
  SetColumnValue: contracts.setColumnValueSchema,
  ColumnValue: contracts.storedColumnValueSchema,
  Comment: contracts.commentSchema,
  CommentBody: contracts.commentBodySchema,
  CommentPage: contracts.commentPageSchema,
  ActivityPage: contracts.activityPageSchema,
  File: contracts.fileSchema,
  FilePage: contracts.filePageSchema,
  FileUpload: contracts.fileUploadSchema,
  FileDownload: contracts.fileDownloadSchema,
  CreateFile: contracts.createFileSchema,
  CreateCommentFile: contracts.createCommentFileSchema,
  ItemPage: contracts.itemPageSchema,
  Item: contracts.itemSchema,
  ItemWithValues: contracts.itemWithValuesSchema,
  CreateItem: contracts.createItemSchema,
  UpdateItem: contracts.updateItemSchema,
  ResetLink: resetLinkResponseSchema,
  ResetLinkForbidden: apiErrorSchema.extend({
    code: z.enum(['FORBIDDEN', 'SESSION_NOT_FRESH']),
  }),
  Health: healthSchema,
  Me: z.object({ user: sessionUserSchema }),
  ApiError: apiErrorSchema,
};
function response(schema: keyof typeof schemas, description: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/' + schema },
      },
    },
  };
}
type SchemaName = keyof typeof schemas;
function operation(
  summary: string,
  status: 200 | 201 | 204,
  output?: SchemaName,
  input?: SchemaName,
) {
  return {
    summary,
    ...(input
      ? { requestBody: { required: true, ...response(input, 'Request body') } }
      : {}),
    responses: {
      [status]: output
        ? response(output, 'Success')
        : { description: 'No content' },
      400: response('ApiError', 'Invalid input'),
      401: response('ApiError', 'Authentication required'),
      403: response('ApiError', 'Insufficient permissions'),
      404: response('ApiError', 'Resource not found'),
      409: response('ApiError', 'Conflicting change'),
    },
  };
}
// Operations that sign storage URLs answer 503 while storage is not configured.
function storageOperation(...args: Parameters<typeof operation>) {
  const op = operation(...args);
  return {
    ...op,
    responses: {
      ...op.responses,
      503: response('ApiError', 'File storage is not configured'),
    },
  };
}
function setValueOperation() {
  const op = operation(
    'Set or clear an item column value',
    200,
    'ColumnValue',
    'SetColumnValue',
  );
  return {
    ...op,
    responses: { ...op.responses, 204: { description: 'Value cleared' } },
  };
}
// Optional retry key: a repeat within 24 h replays the first 201 response.
function idempotentCreate(...args: Parameters<typeof operation>) {
  const op = operation(...args);
  return {
    ...op,
    parameters: [
      {
        name: contracts.IDEMPOTENCY_KEY_HEADER,
        in: 'header',
        required: false,
        description:
          'Per-user retry key; a repeat within 24 h replays the stored response with Idempotent-Replayed: true',
        schema: z.toJSONSchema(contracts.idempotencyKeySchema),
      },
    ],
    responses: {
      ...op.responses,
      422: response(
        'ApiError',
        'Idempotency-Key already used for a different request',
      ),
    },
  };
}
const pathId = (name: string) => ({
  name,
  in: 'path',
  required: true,
  schema: z.toJSONSchema(
    name === 'userId' ? contracts.authUserIdSchema : contracts.domainIdSchema,
  ),
});
const archivedPaging = () => [
  ...paging,
  {
    name: 'archived',
    in: 'query',
    description: 'List archived rows instead (board maintainers only)',
    schema: { type: 'string', enum: ['true', 'false'] },
  },
];
const paging = [
  {
    name: 'limit',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
  {
    name: 'cursor',
    in: 'query',
    schema: z.toJSONSchema(
      contracts.paginationQuerySchema.shape.cursor.unwrap(),
    ),
  },
];
export const openapi = {
  openapi: '3.1.0',
  info: { title: 'GAB API', version: '0.1.0' },
  paths: {
    '/v1/me/preferences': {
      get: operation('Read your notification preferences', 200, 'Preferences'),
      patch: operation(
        'Update your notification preferences',
        200,
        'Preferences',
        'Preferences',
      ),
    },
    '/v1/notifications': {
      get: {
        ...operation(
          'List your visible notifications newest first',
          200,
          'NotificationPage',
        ),
        parameters: [
          ...paging,
          {
            name: 'unread',
            in: 'query',
            schema: { type: 'string', enum: ['true', 'false'] },
          },
        ],
      },
    },
    '/v1/notifications/{notificationId}': {
      parameters: [pathId('notificationId')],
      patch: operation(
        'Mark your notification read or unread',
        200,
        'Notification',
        'NotificationRead',
      ),
    },
    '/v1/notifications/read-all': {
      post: operation('Mark all your visible notifications read', 204),
    },
    '/v1/notifications/unread-count': {
      get: operation(
        'Count your visible unread notifications',
        200,
        'UnreadCount',
      ),
    },
    '/v1/workspaces': {
      get: {
        ...operation('List visible workspaces', 200, 'WorkspacePage'),
        parameters: paging,
      },
      post: idempotentCreate(
        'Create a workspace as a global administrator',
        201,
        'Workspace',
        'CreateWorkspace',
      ),
    },
    '/v1/workspaces/{workspaceId}': {
      parameters: [pathId('workspaceId')],
      patch: operation(
        'Update a workspace as its administrator',
        200,
        'Workspace',
        'UpdateWorkspace',
      ),
    },
    '/v1/workspaces/{workspaceId}/members': {
      parameters: [pathId('workspaceId')],
      get: {
        ...operation(
          'List workspace members as its administrator',
          200,
          'WorkspaceMembers',
        ),
        parameters: paging,
      },
      post: operation(
        'Add a workspace member',
        201,
        'WorkspaceMember',
        'AddWorkspaceMember',
      ),
    },
    '/v1/workspaces/{workspaceId}/members/{userId}': {
      parameters: [pathId('workspaceId'), pathId('userId')],
      patch: operation(
        'Change a workspace role',
        200,
        'WorkspaceMember',
        'UpdateWorkspaceMember',
      ),
      delete: operation('Remove a workspace member', 204),
    },
    '/v1/boards': {
      get: {
        ...operation('List visible boards', 200, 'BoardPage'),
        parameters: [
          {
            name: 'workspaceId',
            in: 'query',
            required: true,
            schema: z.toJSONSchema(contracts.domainIdSchema),
          },
          ...paging,
        ],
      },
      post: idempotentCreate(
        'Create a board as a workspace member',
        201,
        'Board',
        'CreateBoard',
      ),
    },
    '/v1/boards/{boardId}': {
      parameters: [pathId('boardId')],
      get: operation(
        'Read a board and effective capabilities',
        200,
        'BoardDetail',
      ),
      patch: operation(
        'Update a board as its owner',
        200,
        'Board',
        'UpdateBoard',
      ),
      delete: operation('Archive a board as its owner', 204),
    },
    '/v1/boards/{boardId}/members': {
      parameters: [pathId('boardId')],
      get: {
        ...operation('List board members as its owner', 200, 'BoardMembers'),
        parameters: paging,
      },
      post: operation(
        'Add a board member',
        201,
        'BoardMember',
        'AddBoardMember',
      ),
    },
    '/v1/boards/{boardId}/people': {
      parameters: [pathId('boardId')],
      get: {
        ...operation(
          'List active people who can view the board, by name (no emails)',
          200,
          'BoardPeople',
        ),
        parameters: paging,
      },
    },
    '/v1/boards/{boardId}/members/{userId}': {
      parameters: [pathId('boardId'), pathId('userId')],
      patch: operation(
        'Change a board role',
        200,
        'BoardMember',
        'UpdateBoardMember',
      ),
      delete: operation('Remove a board member', 204),
    },
    '/v1/boards/{boardId}/groups': {
      parameters: [pathId('boardId')],
      get: {
        ...operation('List active groups in position order', 200, 'GroupPage'),
        parameters: archivedPaging(),
      },
      post: idempotentCreate('Create group', 201, 'Group', 'CreateGroup'),
    },
    '/v1/groups/{groupId}': {
      parameters: [pathId('groupId')],
      patch: operation('Update group', 200, 'Group', 'UpdateGroup'),
      delete: operation('Archive group', 204),
    },
    '/v1/boards/{boardId}/columns': {
      parameters: [pathId('boardId')],
      get: {
        ...operation(
          'List active columns in position order',
          200,
          'ColumnPage',
        ),
        parameters: archivedPaging(),
      },
      post: idempotentCreate('Create column', 201, 'Column', 'CreateColumn'),
    },
    '/v1/columns/{columnId}': {
      parameters: [pathId('columnId')],
      patch: operation('Update column', 200, 'Column', 'UpdateColumn'),
      delete: operation('Archive column', 204),
    },
    '/v1/boards/{boardId}/items': {
      parameters: [pathId('boardId')],
      get: {
        ...operation(
          'List items with active column values in position order',
          200,
          'ItemPage',
        ),
        parameters: [
          ...archivedPaging(),
          {
            name: 'groupId',
            in: 'query',
            schema: z.toJSONSchema(contracts.domainIdSchema),
          },
          {
            name: 'q',
            in: 'query',
            description: 'Case-insensitive literal substring of the item name',
            schema: { type: 'string' },
          },
          {
            name: 'filter',
            in: 'query',
            description: 'JSON array of column filters; all must match',
            content: {
              'application/json': {
                schema: z.toJSONSchema(contracts.itemFiltersSchema),
              },
            },
          },
        ],
      },
      post: idempotentCreate('Create item', 201, 'Item', 'CreateItem'),
    },
    '/v1/items/{itemId}/columns/{columnId}': {
      parameters: [pathId('itemId'), pathId('columnId')],
      patch: setValueOperation(),
    },
    '/v1/items/{itemId}/comments': {
      parameters: [pathId('itemId')],
      get: {
        ...operation('List comments oldest first', 200, 'CommentPage'),
        parameters: paging,
      },
      post: idempotentCreate('Create a comment', 201, 'Comment', 'CommentBody'),
    },
    '/v1/comments/{commentId}': {
      parameters: [pathId('commentId')],
      patch: operation('Edit your comment', 200, 'Comment', 'CommentBody'),
      delete: operation(
        'Delete a comment and its attachments as its author or board owner',
        204,
      ),
    },
    '/v1/items/{itemId}/files': {
      parameters: [pathId('itemId')],
      get: {
        ...operation('List confirmed item files oldest first', 200, 'FilePage'),
        parameters: paging,
      },
      post: storageOperation(
        'Register an item file and sign its upload URL',
        201,
        'FileUpload',
        'CreateFile',
      ),
    },
    '/v1/comments/{commentId}/files': {
      parameters: [pathId('commentId')],
      get: {
        ...operation(
          'List confirmed comment files oldest first',
          200,
          'FilePage',
        ),
        parameters: paging,
      },
      post: storageOperation(
        'Attach a file to your comment and sign its upload URL',
        201,
        'FileUpload',
        'CreateCommentFile',
      ),
    },
    '/v1/files/{fileId}/confirm': {
      parameters: [pathId('fileId')],
      post: storageOperation(
        'Confirm your upload once storage holds the declared object',
        200,
        'File',
      ),
    },
    '/v1/files/{fileId}/download': {
      parameters: [pathId('fileId')],
      get: storageOperation(
        'Sign a short-lived download URL',
        200,
        'FileDownload',
      ),
    },
    '/v1/files/{fileId}': {
      parameters: [pathId('fileId')],
      delete: operation('Remove a file as its uploader or board owner', 204),
    },
    '/v1/items/{itemId}/activity': {
      parameters: [pathId('itemId')],
      get: {
        ...operation('List item activity newest first', 200, 'ActivityPage'),
        parameters: paging,
      },
    },
    '/v1/items/{itemId}': {
      parameters: [pathId('itemId')],
      get: operation('Read an item', 200, 'ItemWithValues'),
      patch: operation('Update item', 200, 'Item', 'UpdateItem'),
      delete: operation('Archive item', 204),
    },
    '/health': {
      get: { responses: { 200: response('Health', 'Process is healthy') } },
    },
    '/v1/admin/users/{userId}/reset-link': {
      post: {
        summary: 'Generate a single-use password reset link (admin only)',
        parameters: [
          {
            in: 'path',
            name: 'userId',
            required: true,
            schema: z.toJSONSchema(userIdSchema),
          },
        ],
        responses: {
          200: response('ResetLink', 'Reset link; do not cache'),
          400: response('ApiError', 'Invalid user ID'),
          401: response('ApiError', 'Authentication required'),
          403: response(
            'ResetLinkForbidden',
            'A fresh administrator session and trusted origin are required',
          ),
          404: response('ApiError', 'User not found'),
          409: response('ApiError', 'User is banned'),
          429: response('ApiError', 'Rate limit reached'),
        },
      },
    },
    '/v1/me': {
      get: {
        responses: {
          200: response('Me', 'Current user'),
          401: response('ApiError', 'Authentication required'),
          500: response('ApiError', 'Internal server error'),
        },
      },
    },
  },
  // Give embedded schemas their own resource root for Zod's recursive $defs (JSON details).
  components: {
    schemas: Object.fromEntries(
      Object.entries(schemas).map(([name, schema]) => [
        name,
        {
          $id: 'urn:gab:api:' + name,
          ...z.toJSONSchema(schema, {
            // CreateBoard defaults visibility on output; callers may omit it on input.
            // Column creation also defaults settings for types that accept empty settings.
            io: name.startsWith('Create') ? 'input' : 'output',
          }),
        },
      ]),
    ),
  },
};
