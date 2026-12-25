import { NextResponse, type NextRequest } from 'next/server';
import { getToken, requestBackend, sessionCookie } from '@/lib/backend';
import { MAX_PDF_BYTES } from '@/lib/contracts';

const uuid =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const allowed = {
  GET: [new RegExp('^documents(?:/' + uuid + '/indexing)?$', 'i')],
  POST: [
    /^auth\/(login|register|logout)$/,
    /^rag\/ask$/,
    /^documents\/upload$/,
    new RegExp('^documents/' + uuid + '/indexing/retry$', 'i'),
  ],
  DELETE: [new RegExp('^documents/' + uuid + '$', 'i')],
};
const noCache = { 'Cache-Control': 'private, no-store' };

function problem(message: string, status: number) {
  return NextResponse.json({ message }, { status, headers: noCache });
}

async function limitedBody(request: NextRequest, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body?.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  while (reader) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(new Uint8Array(value));
  }
  return new Blob(parts);
}

async function handle(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const route = (await context.params).path.join('/');
  const method = request.method as keyof typeof allowed;
  if (!allowed[method]?.some((pattern) => pattern.test(route)))
    return problem('Endpoint not found.', 404);

  const origin = request.headers.get('origin');
  if (
    method !== 'GET' &&
    (request.headers.get('sec-fetch-site') === 'cross-site' ||
      (origin &&
        (!URL.canParse(origin) ||
          new URL(origin).host !== request.headers.get('host'))))
  ) {
    return problem(
      'This request must come from the ContractIQ workspace.',
      403,
    );
  }

  const auth = route === 'auth/login' || route === 'auth/register';
  const secure =
    request.nextUrl.protocol === 'https:' ||
    process.env.CONTRACTIQ_SECURE_COOKIE === 'true';
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
  };
  if (route === 'auth/logout') {
    const response = new NextResponse(null, { status: 204, headers: noCache });
    response.cookies.set(sessionCookie, '', { ...cookieOptions, maxAge: 0 });
    return response;
  }
  const token = auth ? undefined : await getToken();
  if (!auth && !token) return problem('Sign in to continue.', 401);
  const contentType = request.headers.get('content-type');
  const upload = route === 'documents/upload';
  if (upload && !contentType?.startsWith('multipart/form-data;'))
    return problem('Select a PDF to upload.', 415);

  try {
    const body = request.body
      ? await limitedBody(
          request,
          upload ? MAX_PDF_BYTES + 64 * 1024 : 16 * 1024,
        )
      : undefined;
    if (body === null)
      return problem(
        upload ? 'PDF uploads are limited to 10 MiB.' : 'Request is too large.',
        413,
      );
    const upstream = await requestBackend(
      '/' + route,
      {
        method,
        body,
        headers: contentType ? { 'content-type': contentType } : undefined,
      },
      token,
    );

    if (auth && upstream.ok) {
      const { accessToken } = (await upstream.json()) as {
        accessToken?: unknown;
      };
      if (typeof accessToken !== 'string' || !accessToken)
        return problem('The API did not establish a session.', 502);
      const response = NextResponse.json(
        { signedIn: true },
        { status: upstream.status, headers: noCache },
      );
      response.cookies.set(sessionCookie, accessToken, cookieOptions);
      return response;
    }
    const response = new NextResponse(upstream.body, {
      status: upstream.status,
      headers: {
        ...noCache,
        'content-type':
          upstream.headers.get('content-type') ?? 'application/json',
      },
    });
    if (!auth && upstream.status === 401)
      response.cookies.set(sessionCookie, '', { ...cookieOptions, maxAge: 0 });
    return response;
  } catch {
    return problem(
      'The ContractIQ API did not respond. Try again shortly.',
      503,
    );
  }
}

export { handle as GET, handle as POST, handle as DELETE };
