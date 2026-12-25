import { cookies } from 'next/headers';

export const sessionCookie = 'contractiq_session';

export async function getToken() {
  return (await cookies()).get(sessionCookie)?.value;
}

export function requestBackend(
  path: string,
  init: RequestInit = {},
  token?: string,
) {
  const base =
    process.env.CONTRACTIQ_API_URL?.trim() || 'http://127.0.0.1:3001';
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', 'Bearer ' + token);
  return fetch(new URL(path, base), {
    ...init,
    headers,
    cache: 'no-store',
    redirect: 'error',
    signal: init.signal ?? AbortSignal.timeout(120_000),
  });
}
