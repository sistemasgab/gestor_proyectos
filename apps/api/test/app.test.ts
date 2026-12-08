import { FakeEmailSender } from '../src/email/port.js';
import { apiErrorSchema } from '@gab/shared';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import type { SessionResolver, SessionUser } from '../src/auth.js';
import { readEnv } from '../src/env.js';
import { AppError } from '../src/errors.js';
import { createLogger } from '../src/logging.js';

const env = readEnv({
  NODE_ENV: 'production',
  TRUSTED_ORIGINS: 'https://app.example',
});
const user: SessionUser = {
  id: 'u1',
  name: 'Ada',
  role: 'member',
  email: 'ada@example.org',
};
function fixture(resolveSession: SessionResolver = async () => null) {
  let logs = '';
  const logger = createLogger(env, {
    write: (line: string) => {
      logs += line;
    },
  });
  const reportError = vi.fn();
  return {
    app: createApp({
      emailSender: new FakeEmailSender(),
      env,
      resolveSession,
      logger,
      reportError,
    }),
    reportError,
    logs: () => logs,
    logger,
  };
}

describe('HTTP contracts', () => {
  it('serves health independently of sessions and echoes the request ID', async () => {
    const { app } = fixture(async () => {
      throw Error('unexpected session lookup');
    });
    await request(app)
      .get('/health')
      .set('x-request-id', 'req-42')
      .expect('x-request-id', 'req-42')
      .expect(200, { status: 'ok' });
  });
  it('requires a session', async () => {
    const res = await request(fixture().app).get('/v1/me').expect(401);
    expect(apiErrorSchema.parse(res.body).code).toBe('UNAUTHENTICATED');
    expect(res.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
  });
  it('returns only the public session user', async () => {
    const { app, logs } = fixture(async () => ({
      ...user,
      token: 'private-token',
    }));
    await request(app).get('/v1/me').expect(200, { user });
    expect(logs()).toContain('"userId":"u1"');
  });
  it('returns a typed 404', async () => {
    const res = await request(fixture().app).get('/missing').expect(404);
    expect(apiErrorSchema.parse(res.body).code).toBe('NOT_FOUND');
  });
  it('rejects malformed JSON', async () => {
    const res = await request(fixture().app)
      .post('/missing')
      .type('json')
      .send('{')
      .expect(400);
    expect(apiErrorSchema.parse(res.body).code).toBe('VALIDATION_ERROR');
  });
  it('preserves an application error', async () => {
    const { app } = fixture(async () => {
      throw new AppError('FORBIDDEN', 403, 'Not allowed', { scope: 'read' });
    });
    const res = await request(app).get('/v1/me').expect(403);
    expect(apiErrorSchema.parse(res.body)).toEqual({
      code: 'FORBIDDEN',
      message: 'Not allowed',
      details: { scope: 'read' },
    });
  });
  it('does not classify a resolver validation failure as a client error', async () => {
    const { app } = fixture(async () => {
      z.string().parse(null);
      return null;
    });
    const res = await request(app).get('/v1/me').expect(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
  });
  it('does not expose internal failures', async () => {
    const { app } = fixture(async () => {
      throw Error('private diagnostic');
    });
    const res = await request(app).get('/v1/me').expect(500);
    expect(apiErrorSchema.parse(res.body).code).toBe('INTERNAL_ERROR');
    expect(res.text).not.toContain('private diagnostic');
  });
  it('never logs recovery links, credentials or nested secret fields', async () => {
    const { app, logs, logger } = fixture();
    logger.info({
      payload: {
        nested: {
          password: 'secret-password',
          otp: 'secret-otp',
          token: 'secret-token',
          code: 'secret-code',
        },
      },
    });
    await request(app)
      .get('/recover/secret-path?token=secret-query&code=secret-code')
      .set('cookie', 'secret-cookie')
      .set('authorization', 'secret-auth')
      .expect(404);
    expect(logs()).toContain('"statusCode":404');
    expect(logs()).not.toContain('secret-');
  });
  it('publishes the API contracts', async () => {
    const { body } = await request(fixture().app)
      .get('/v1/openapi.json')
      .expect(200);
    expect(Object.keys(body.paths).sort()).toEqual([
      '/health',
      '/v1/admin/users/{userId}/reset-link',
      '/v1/boards',
      '/v1/boards/{boardId}',
      '/v1/boards/{boardId}/columns',
      '/v1/boards/{boardId}/groups',
      '/v1/boards/{boardId}/items',
      '/v1/boards/{boardId}/members',
      '/v1/boards/{boardId}/members/{userId}',
      '/v1/boards/{boardId}/people',
      '/v1/columns/{columnId}',
      '/v1/comments/{commentId}',
      '/v1/comments/{commentId}/files',
      '/v1/files/{fileId}',
      '/v1/files/{fileId}/confirm',
      '/v1/files/{fileId}/download',
      '/v1/groups/{groupId}',
      '/v1/items/{itemId}',
      '/v1/items/{itemId}/activity',
      '/v1/items/{itemId}/columns/{columnId}',
      '/v1/items/{itemId}/comments',
      '/v1/items/{itemId}/files',
      '/v1/me',
      '/v1/me/preferences',
      '/v1/notifications',
      '/v1/notifications/read-all',
      '/v1/notifications/unread-count',
      '/v1/notifications/{notificationId}',
      '/v1/workspaces',
      '/v1/workspaces/{workspaceId}',
      '/v1/workspaces/{workspaceId}/members',
      '/v1/workspaces/{workspaceId}/members/{userId}',
    ]);
    expect(body.components.schemas.ApiError.properties.code.enum).toContain(
      'INTERNAL_ERROR',
    );
  });
  it('allows credentials only for listed origins', async () => {
    const { app } = fixture();
    await request(app)
      .get('/health')
      .set('Origin', 'https://app.example')
      .expect('access-control-allow-origin', 'https://app.example')
      .expect('access-control-allow-credentials', 'true');
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://elsewhere.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
it('names invalid environment settings without echoing their values', () => {
  expect(() => readEnv({ PORT: 'bad-port' })).toThrow(/PORT/);
  expect(() => readEnv({ TRUSTED_ORIGINS: '*' })).toThrow(/TRUSTED_ORIGINS/);
});
it('reports a malformed resolver result as a logged server error', async () => {
  const { app, logs, reportError } = fixture(
    async () => ({ ...user, role: 'invalid' }) as unknown as SessionUser,
  );
  const res = await request(app).get('/v1/me').expect(500);
  expect(res.body.code).toBe('INTERNAL_ERROR');
  expect(logs()).toContain('"stack"');
  expect(reportError).toHaveBeenCalledOnce();
});
it.each(['not safe', 'x'.repeat(129)])(
  'replaces invalid request IDs',
  async (id) => {
    await request(fixture().app)
      .get('/health')
      .set('x-request-id', id)
      .expect('x-request-id', /^[a-f0-9-]{36}$/);
  },
);
it('preserves unsupported charset errors', async () => {
  await request(fixture().app)
    .post('/')
    .set('Content-Type', 'application/json; charset=latin1')
    .send('{}')
    .expect(415);
});
it('keeps diagnostic frames but omits error payloads', async () => {
  const { app, logs } = fixture(async () => {
    throw Object.assign(Error('private-data'), {
      body: 'private-data',
      code: 'ECONNRESET',
    });
  });
  await request(app).get('/v1/me').expect(500);
  expect(logs()).toContain('ECONNRESET');
  const failure = logs()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .find((record) => record.msg === 'Request failed');
  expect(failure.err.stack).toContainEqual(
    expect.stringMatching(/^[\w.-]+\.[cm]?[jt]s:\d+:\d+$/),
  );
  expect(logs()).not.toContain('private-data');
});
