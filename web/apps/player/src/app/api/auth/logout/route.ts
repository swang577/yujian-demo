import { NextResponse, type NextRequest } from 'next/server';
import { clientIpHeaders } from '@/lib/client-ip';
import { backendUrl, REFRESH_COOKIE } from '@/lib/cookies';
import { csrfFailure } from '@/lib/route-guard';
import { clearSessionCookies } from '@/lib/session';

export const runtime = 'nodejs';

/** Revokes the refresh family on the backend (best effort), then always clears the three cookies. */
export async function POST(request: NextRequest) {
  const blocked = csrfFailure(request);
  if (blocked) return blocked;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (refreshToken) {
    try {
      await fetch(`${backendUrl()}/v1/auth/logout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...clientIpHeaders(request.headers) },
        body: JSON.stringify({ refreshToken }),
        cache: 'no-store',
      });
    } catch {
      // The cookies are cleared regardless; the refresh token expires on its own.
    }
  }
  const response = NextResponse.json({ ok: true });
  clearSessionCookies(response, true);
  return response;
}
