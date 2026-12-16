import { fetchStorage } from '@aiyundong/api-client/storage';
import { serverBaseUrl } from '@aiyundong/api-client/server';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { errorJson, withSession } from '@/lib/session-proxy';
import { UUID_RE } from '@/lib/tenant';

export const runtime = 'nodejs';

/** Same-origin image: the signed storage URL is fetched here and never handed to the browser. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  if (!UUID_RE.test(assetId)) return errorJson(404, 'NOT_FOUND', 'Not found');
  return withSession(await cookies(), async (session) => {
    const upstream = await session.call((token) =>
      fetch(`${serverBaseUrl()}/v1/media/assets/${assetId}/read-url`, {
        method: 'POST',
        headers: { accept: 'application/json', authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ variant: 'medium' }),
        cache: 'no-store',
      }),
    );
    if (!upstream.ok) return errorJson(upstream.status, 'NOT_FOUND', 'Not available');
    const { url } = (await upstream.json()) as { url: string };
    const file = await fetchStorage(url, { cache: 'no-store' });
    const type = file.headers.get('content-type') ?? '';
    if (!file.ok || !type.startsWith('image/') || type.includes('svg')) return errorJson(404, 'NOT_FOUND', 'Not available');
    return new NextResponse(await file.arrayBuffer(), {
      headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=300' },
    });
  });
}
