import { createAuthClient } from 'better-auth/react';
import { adminClient, emailOTPClient } from 'better-auth/client/plugins';
import { queryOptions } from '@tanstack/react-query';
import { useRef } from 'react';
import type { z } from 'zod';
import {
  IDEMPOTENCY_KEY_HEADER,
  paginatedResponseSchema,
  resetLinkResponseSchema,
} from '@gab/shared';
export const auth = createAuthClient({
  plugins: [adminClient(), emailOTPClient()],
  fetchOptions: { credentials: 'include' },
});
export class Failure extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super('Request failed');
  }
}
// The API layer owns session expiry for queries and imperative calls alike.
function requestFailure(
  status: number,
  code?: string,
  protectedRequest = true,
) {
  if (protectedRequest && status === 401)
    window.dispatchEvent(new Event('session-ended'));
  return new Failure(status, code);
}
export async function unwrap<T>(
  result: PromiseLike<{
    data: T | null;
    error: { status: number; code?: string } | null;
  }>,
  protectedRequest = true,
) {
  const { data, error } = await result;
  if (error) throw requestFailure(error.status, error.code, protectedRequest);
  return data;
}
export const session = queryOptions({
  queryKey: ['session'],
  queryFn: async () => {
    const data = await unwrap(auth.getSession());
    if (!data || data.user.banned) throw requestFailure(401);
    return data.user;
  },
  retry: false,
});
// Every /v1 request goes through here: cookies, session expiry, error codes.
async function send(path: string, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, credentials: 'include' });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw requestFailure(
      res.status,
      typeof body?.code === 'string' ? body.code : undefined,
    );
  }
  return res;
}
async function v1<T extends z.ZodType>(
  path: string,
  schema: T,
  init: RequestInit = {},
): Promise<z.output<T>> {
  const res = await send(path, init);
  return schema.parse(await res.json());
}
export function issueLink(id: string) {
  return v1(
    '/v1/admin/users/' + encodeURIComponent(id) + '/reset-link',
    resetLinkResponseSchema,
    { method: 'POST', cache: 'no-store' },
  );
}
// Signed URLs expire: always ask the API again, never reuse a cached response.
export function getUncached<T extends z.ZodType>(path: string, schema: T) {
  return v1(path, schema, { cache: 'no-store' });
}
// Bytes go straight to storage with exactly the signed headers: no cookies or
// credentials leave for the storage origin.
export async function putSigned(
  upload: { url: string; headers: Record<string, string> },
  body: Blob,
) {
  const res = await fetch(upload.url, {
    method: 'PUT',
    headers: upload.headers,
    body,
    credentials: 'omit',
  });
  if (!res.ok) throw new Failure(res.status, 'UPLOAD_FAILED');
}
export function getJson<T extends z.ZodType>(
  path: string,
  schema: T,
  query: Record<string, string | null | undefined> = {},
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (value != null) params.set(key, value);
  const search = params.size ? '?' + params.toString() : '';
  return v1(path + search, schema);
}
export function postJson<T extends z.ZodType>(
  path: string,
  body: unknown,
  schema: T,
  { idempotencyKey }: { idempotencyKey?: string } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers[IDEMPOTENCY_KEY_HEADER] = idempotencyKey;
  return v1(path, schema, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}
// A 204 (for example, a cleared column value) resolves to undefined.
export async function patchJson<T extends z.ZodType>(
  path: string,
  body: unknown,
  schema?: T,
): Promise<z.output<T> | undefined> {
  const res = await send(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 204 || !schema) return undefined;
  return schema.parse(await res.json());
}
export async function deleteJson(path: string) {
  await send(path, { method: 'DELETE' });
}
// Bounded so a misbehaving cursor cannot loop forever.
export const MAX_LIST_PAGES = 10;
export async function getAllPages<T extends z.ZodType>(
  path: string,
  item: T,
  query: Record<string, string> = {},
) {
  const schema = paginatedResponseSchema(item);
  const items: z.output<T>[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < MAX_LIST_PAGES; n++) {
    const page: z.output<typeof schema> = await getJson(path, schema, {
      ...query,
      limit: '100',
      cursor,
    });
    items.push(...page.items);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return items;
}
// One key per user action: a retry of the same payload after a failure reuses
// it, so the API replays instead of creating twice; success or a different
// payload starts a new action.
export function useIdempotentAction() {
  const pending = useRef<{ key: string; payload: string } | null>(null);
  return async function run<R>(
    payload: unknown,
    action: (idempotencyKey: string) => Promise<R>,
  ) {
    const serialized = JSON.stringify(payload);
    if (pending.current?.payload !== serialized)
      pending.current = { key: crypto.randomUUID(), payload: serialized };
    const result = await action(pending.current.key);
    pending.current = null;
    return result;
  };
}
export function describe(error: unknown, fallback: string) {
  return error instanceof Failure && error.status === 429
    ? 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.'
    : error instanceof Failure && error.status >= 400 && error.status < 500
      ? fallback
      : 'No se pudo completar la solicitud. Compruebe su conexión e inténtelo de nuevo.';
}
