import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse } from '@/lib/bff';
import { clientIpHeaders } from '@/lib/client-ip';
import { backendUrl } from '@/lib/cookies';
import { parseApiError } from '@/lib/errors';
import { isMainlandMobile, isSmsCode, phoneToE164 } from '@/lib/phone';
import { csrfFailure, readJsonBody } from '@/lib/route-guard';
import { setSessionCookies } from '@/lib/session';
import { PLAYER_DEVICE_LABEL, PLAYER_LOGIN_PLATFORM } from '@/modules/identity/lib/platform';

export const runtime = 'nodejs';

/** Exchanges phone + code for the session. Tokens go to httpOnly cookies only; the body carries none. */
export async function POST(request: NextRequest) {
  const blocked = csrfFailure(request);
  if (blocked) return blocked;
  const body = await readJsonBody(request);
  const phone = typeof body?.phone === 'string' ? body.phone : '';
  const code = typeof body?.code === 'string' ? body.code : '';
  if (!isMainlandMobile(phone) || !isSmsCode(code)) return errorResponse(400, 'VALIDATION_FAILED');
  try {
    const upstream = await fetch(`${backendUrl()}/v1/auth/sms/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': crypto.randomUUID(), ...clientIpHeaders(request.headers) },
      body: JSON.stringify({ phone: phoneToE164(phone), code, platform: PLAYER_LOGIN_PLATFORM, deviceLabel: PLAYER_DEVICE_LABEL }),
      cache: 'no-store',
    });
    const payload: unknown = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      const error = parseApiError(payload);
      return NextResponse.json({ error: { code: error.code, requestId: error.requestId ?? crypto.randomUUID() } }, { status: upstream.status });
    }
    const data = payload as { accessToken?: unknown; refreshToken?: unknown; expiresIn?: unknown } | null;
    if (!data || typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string') {
      return errorResponse(502, 'UNEXPECTED_SHAPE');
    }
    const response = NextResponse.json({ ok: true });
    setSessionCookies(response, {
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      expiresIn: typeof data.expiresIn === 'number' ? data.expiresIn : 900,
    });
    return response;
  } catch {
    return errorResponse(502, 'UPSTREAM_UNAVAILABLE');
  }
}
