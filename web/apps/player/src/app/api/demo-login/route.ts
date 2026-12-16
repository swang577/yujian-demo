import { NextRequest, NextResponse } from 'next/server';
import { demoLoginEnabled, findDemoAccount, obtainDemoCode } from '@aiyundong/api-client/server';
import { errorResponse } from '@/lib/bff';
import { backendUrl } from '@/lib/cookies';
import { csrfFailure, readJsonBody } from '@/lib/route-guard';
import { POST as verify } from '../auth/verify/route';

export const runtime = 'nodejs';

/** Local demo only (APP_ENV=local, DEMO_LOGIN=1). Signs in one of the fixed sample accounts through the normal SMS flow. */
export async function POST(request: NextRequest) {
  if (!demoLoginEnabled()) return NextResponse.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
  const blocked = csrfFailure(request);
  if (blocked) return blocked;
  const body = await readJsonBody(request);
  const account = findDemoAccount('player', body?.id);
  if (!account) return errorResponse(400, 'VALIDATION_FAILED');
  const got = await obtainDemoCode({ backendUrl: backendUrl(), requestPath: '/v1/auth/sms/request', phone: account.phone });
  if (!got.ok) return errorResponse(502, 'UPSTREAM_UNAVAILABLE');
  return verify(
    new NextRequest(new URL('/api/auth/verify', request.url), {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify({ phone: account.phone, code: got.code }),
    }),
  );
}
