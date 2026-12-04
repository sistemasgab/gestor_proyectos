import { createAuthClient } from 'better-auth/react';
import { adminClient, emailOTPClient } from 'better-auth/client/plugins';
import { queryOptions } from '@tanstack/react-query';
import { resetLinkResponseSchema } from '@gab/shared';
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
export async function issueLink(id: string) {
  const res = await fetch(
    '/v1/admin/users/' + encodeURIComponent(id) + '/reset-link',
    { method: 'POST', credentials: 'include', cache: 'no-store' },
  );
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw requestFailure(
      res.status,
      typeof body?.code === 'string' ? body.code : undefined,
    );
  }
  return resetLinkResponseSchema.parse(await res.json());
}
export function describe(error: unknown, fallback: string) {
  return error instanceof Failure && error.status === 429
    ? 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.'
    : error instanceof Failure && error.status >= 400 && error.status < 500
      ? fallback
      : 'No se pudo completar la solicitud. Compruebe su conexión e inténtelo de nuevo.';
}
