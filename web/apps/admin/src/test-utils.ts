export function makeJwt(claims: Record<string, unknown>): string {
  const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(claims)}.fakesignature`;
}

export function accessClaims(overrides: Record<string, unknown> = {}, nowSeconds = Math.floor(Date.now() / 1000)) {
  return {
    sub: 'f56cde22-1c3e-4d5a-b3dd-1e3e5952dafa',
    roles: ['super_admin'],
    realm: 'admin',
    purpose: 'access',
    mfaAt: nowSeconds,
    iat: nowSeconds,
    exp: nowSeconds + 900,
    ...overrides,
  };
}

export function post(path: string, body: unknown, opts: { csrf?: boolean; cookies?: string } = {}): Request {
  const csrf = opts.csrf ?? true;
  const cookie = [csrf ? 'ayd_admin_csrf=csrf-token' : '', opts.cookies ?? ''].filter(Boolean).join('; ');
  return new Request(`http://localhost:3101${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-csrf-token': 'csrf-token' } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

export function upstreamError(status: number, code: string): Response {
  return new Response(JSON.stringify({ error: { code, message: '后端文字', requestId: 'r' } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function upstreamJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
