import { serverBaseUrl } from '@aiyundong/api-client/server';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { CSRF_COOKIE, TENANT_COOKIE } from '@/lib/cookies';
import { errorJson, sameToken, setTenantCookie, withSession } from '@/lib/session-proxy';
import { isSelectable, UUID_RE, type TenantInfo } from '@/lib/tenant';

export const runtime = 'nodejs';

/** Accept a staff invitation. The user may have no venue yet, so this does not go through the tenant proxy. */
export async function POST(request: NextRequest) {
  const jar = await cookies();
  if (!sameToken(jar.get(CSRF_COOKIE)?.value, request.headers.get('x-csrf-token'))) {
    return errorJson(403, 'CSRF_MISMATCH', 'CSRF token mismatch');
  }
  const body = (await request.json().catch(() => null)) as { invitationId?: unknown } | null;
  const id = typeof body?.invitationId === 'string' ? body.invitationId : '';
  if (!UUID_RE.test(id)) return errorJson(400, 'VALIDATION_FAILED', 'invitationId must be a uuid');
  const idem = request.headers.get('idempotency-key') ?? crypto.randomUUID();
  return withSession(jar, async (session) => {
    const upstream = await session.call((token) =>
      fetch(`${serverBaseUrl()}/v1/staff-invitations/${id}/accept`, {
        method: 'POST',
        headers: { accept: 'application/json', authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': idem },
        body: '{}',
        cache: 'no-store',
      }),
    );
    const text = await upstream.text();
    const res = new NextResponse(text, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' } });
    if (upstream.ok) {
      const tenantId = (JSON.parse(text || '{}') as { tenantId?: string }).tenantId;
      if (tenantId) {
        // Only select it if the backend lists it as a verified venue of this user.
        const list = await fetch(`${serverBaseUrl()}/v1/me/tenants`, { headers: { accept: 'application/json', authorization: `Bearer ${session.token}` }, cache: 'no-store' });
        const tenants = list.ok ? ((await list.json()) as { tenants: TenantInfo[] }).tenants : [];
        const chosen = tenants.find((t) => t.id === tenantId);
        if (chosen && isSelectable(chosen)) setTenantCookie(res, tenantId, TENANT_COOKIE);
      }
    }
    return res;
  });
}
