import { apiErrorSchema } from '@gab/shared';
import { z } from 'zod';
import { sessionUserSchema } from './auth.js';

export const healthSchema = z.object({ status: z.literal('ok') });
const schemas = {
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
