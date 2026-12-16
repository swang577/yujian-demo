import { demoLoginEnabled, findDemoAccount, obtainDemoCode } from '@aiyundong/api-client/server';
import { MERCHANT_SMS_REQUEST_PATH } from '@aiyundong/api-client/phone';
import { POST as verify } from '../auth/verify/route';

export const runtime = 'nodejs';

function fail(status: number, code: string): Response {
  return new Response(JSON.stringify({ error: { code, message: code, requestId: crypto.randomUUID() } }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/** Local demo only (APP_ENV=local, DEMO_LOGIN=1). Signs in one of the fixed sample accounts through the normal SMS flow. */
export async function POST(request: Request): Promise<Response> {
  if (!demoLoginEnabled()) return fail(404, 'NOT_FOUND');
  const body: unknown = await request.clone().json().catch(() => null);
  const id = typeof body === 'object' && body !== null ? (body as { id?: unknown }).id : undefined;
  const account = findDemoAccount('merchant', id);
  if (!account) return fail(400, 'INVALID_INPUT');
  const got = await obtainDemoCode({
    backendUrl: process.env.BACKEND_URL || 'http://localhost:8080',
    requestPath: MERCHANT_SMS_REQUEST_PATH,
    phone: account.phone,
  });
  if (!got.ok) return fail(502, 'UPSTREAM_UNAVAILABLE');
  // The verify handler checks the CSRF header and cookie from this same request, then sets the session.
  return verify(
    new Request(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify({ phone: account.phone, code: got.code }),
    }),
  );
}
