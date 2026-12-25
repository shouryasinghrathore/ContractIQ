import type {
  Answer,
  ContractDocument,
  IndexStatus,
  Question,
} from './contracts';

async function api<T>(
  path: string,
  options: RequestInit = {},
  redirectOnUnauthorized = true,
): Promise<T> {
  const response = await fetch('/api/' + path, {
    ...options,
    cache: 'no-store',
  });
  if (!response.ok) {
    if (response.status === 401 && redirectOnUnauthorized)
      window.location.replace('/login?expired=1');
    const error = (await response.json().catch(() => null)) as {
      message?: string | string[];
    } | null;
    throw new Error(
      (Array.isArray(error?.message) ? error.message[0] : error?.message) ||
        (response.status === 429
          ? 'Too many requests. Wait a moment and try again.'
          : 'Something went wrong. Please try again.'),
    );
  }
  return response.status === 204
    ? (undefined as T)
    : (response.json() as Promise<T>);
}

function json(body: object): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export const contractApi = {
  authenticate: (mode: 'login' | 'register', email: string, password: string) =>
    api('auth/' + mode, json({ email, password }), false),
  logout: () => api('auth/logout', { method: 'POST' }, false),
  documents: () => api<ContractDocument[]>('documents'),
  status: (id: string, signal?: AbortSignal) =>
    api<IndexStatus>('documents/' + id + '/indexing', { signal }),
  upload: (file: File) => {
    const form = new FormData();
    form.set('file', file);
    return api<ContractDocument>('documents/upload', {
      method: 'POST',
      body: form,
    });
  },
  remove: (id: string) => api<void>('documents/' + id, { method: 'DELETE' }),
  retry: (id: string) =>
    api<IndexStatus>('documents/' + id + '/indexing/retry', { method: 'POST' }),
  ask: (question: Question) => api<Answer>('rag/ask', json(question)),
};
