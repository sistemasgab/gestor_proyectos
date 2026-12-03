import { userIdSchema } from './auth/reset-link.js';
import { apiErrorSchema, resetLinkResponseSchema } from '@gab/shared';
import { z } from 'zod';
import { sessionUserSchema } from './auth.js';

export const healthSchema = z.object({ status: z.literal('ok') });
const schemas = {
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
export const openapi = {
  openapi: '3.1.0',
  info: { title: 'GAB API', version: '0.1.0' },
  paths: {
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
        { $id: 'urn:gab:api:' + name, ...z.toJSONSchema(schema) },
      ]),
    ),
  },
};
