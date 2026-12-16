import { serverBaseUrl } from '@aiyundong/api-client/server';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { CSRF_COOKIE, TENANT_COOKIE } from '@/lib/cookies';
import { errorJson, sameToken, setTenantCookie, withSession } from '@/lib/session-proxy';
import { isSelectable, UUID_RE, type TenantInfo } from '@/lib/tenant';

export const runtime = 'nodejs';

/** Switch the active tenant. Membership is verified against the backend; the cookie only stores the uuid. */
export async function POST(request: NextRequest) {
  const jar = await cookies();
  if (!sameToken(jar.get(CSRF_COOKIE)?.value, request.headers.get('x-csrf-token'))) {
    return errorJson(403, 'CSRF_MISMATCH', 'CSRF token mismatch');
  }
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown } | null;
  const tenantId = typeof body?.tenantId === 'string' ? body.tenantId : '';
  if (!UUID_RE.test(tenantId)) return errorJson(400, 'VALIDATION_FAILED', 'tenantId must be a uuid');
  return withSession(jar, async (session) => {
    const upstream = await session.call((token) =>
      fetch(`${serverBaseUrl()}/v1/me/tenants`, { headers: { accept: 'application/json', authorization: `Bearer ${token}` }, cache: 'no-store' }),
    );
    if (upstream.status === 401) return errorJson(401, 'UNAUTHORIZED', 'Session expired');
    if (!upstream.ok) return errorJson(502, 'UPSTREAM_UNAVAILABLE', 'Backend unavailable');
    const { tenants } = (await upstream.json()) as { tenants: TenantInfo[] };
    const chosen = tenants.find((t) => t.id === tenantId);
    const res = chosen && isSelectable(chosen) ? NextResponse.json({ ok: true }) : errorJson(403, 'FORBIDDEN', 'Not a verified venue of yours');
    if (chosen && isSelectable(chosen)) setTenantCookie(res, tenantId, TENANT_COOKIE);
    return res;
  });
}
