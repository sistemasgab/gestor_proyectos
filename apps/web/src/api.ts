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
export async function unwrap<T>(
  result: PromiseLike<{
    data: T | null;
    error: { status: number; code?: string } | null;
  }>,
  protectedRequest = true,
) {
  const { data, error } = await result;
  if (error) {
    const failure = new Failure(error.status, error.code);
    if (protectedRequest && error.status === 401)
      window.dispatchEvent(new Event('session-ended'));
    throw failure;
  }
  return data;
}
export const session = queryOptions({
  queryKey: ['session'],
  queryFn: async () => {
    const data = await unwrap(auth.getSession(), false);
    if (!data || data.user.banned) throw new Failure(401);
    return data.user;
  },
  retry: false,
});
export async function issueLink(id: string) {
  const res = await fetch(
    '/v1/admin/users/' + encodeURIComponent(id) + '/reset-link',
    { method: 'POST', credentials: 'include', cache: 'no-store' },
  );
  if (res.status === 401) window.dispatchEvent(new Event('session-ended'));
  if (!res.ok) throw new Failure(res.status, (await res.json()).code);
  return resetLinkResponseSchema.parse(await res.json());
}
export function describe(error: unknown, fallback: string) {
  return error instanceof Failure && error.status === 429
    ? 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.'
    : error instanceof Failure && error.status >= 400 && error.status < 500
      ? fallback
      : 'No se pudo completar la solicitud. Compruebe su conexión e inténtelo de nuevo.';
}
