import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse } from '@/lib/bff';
import { clientIpHeaders } from '@/lib/client-ip';
import { backendUrl } from '@/lib/cookies';
import { parseApiError } from '@/lib/errors';
import { isMainlandMobile, phoneToE164 } from '@/lib/phone';
import { csrfFailure, readJsonBody } from '@/lib/route-guard';

export const runtime = 'nodejs';

/** Body `{phone}` is the 11-digit mainland number; the +86 prefix is added here. The phone is never logged. */
export async function POST(request: NextRequest) {
  const blocked = csrfFailure(request);
  if (blocked) return blocked;
  const body = await readJsonBody(request);
  const phone = typeof body?.phone === 'string' ? body.phone : '';
  if (!isMainlandMobile(phone)) return errorResponse(400, 'VALIDATION_FAILED');
  try {
    const upstream = await fetch(`${backendUrl()}/v1/auth/sms/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': crypto.randomUUID(), ...clientIpHeaders(request.headers) },
      body: JSON.stringify({ phone: phoneToE164(phone) }),
      cache: 'no-store',
    });
    if (upstream.ok) return NextResponse.json({ ok: true });
    const payload: unknown = await upstream.json().catch(() => null);
    const error = parseApiError(payload);
    const headers: Record<string, string> = {};
    const retryAfter = upstream.headers.get('retry-after');
    if (retryAfter) headers['retry-after'] = retryAfter;
    const code = upstream.status === 429 ? 'TOO_MANY_REQUESTS' : error.code;
    return NextResponse.json({ error: { code, requestId: error.requestId ?? crypto.randomUUID() } }, { status: upstream.status, headers });
  } catch {
    return errorResponse(502, 'UPSTREAM_UNAVAILABLE');
  }
}
