import { fetchStorage } from '@aiyundong/api-client/storage';
import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse } from '@/lib/bff';
import { isImageType } from '@/lib/media';
import { authedBackend } from '@/lib/upstream';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

const VARIANTS = new Set(['thumb', 'medium', 'original']);

/** Same-origin image bytes. The backend decides who may read: today only the uploader. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  const variant = request.nextUrl.searchParams.get('variant') ?? 'medium';
  if (!isUuid(assetId) || !VARIANTS.has(variant)) return errorResponse(404, 'NOT_FOUND');
  const { call, finish } = authedBackend(request);
  try {
    const signed = await call(`media/assets/${assetId}/read-url`, { method: 'POST', body: { variant } });
    if (signed.status === 502) return finish(errorResponse(502, 'UPSTREAM_UNAVAILABLE'));
    if (!signed.ok) return finish(errorResponse(signed.status === 401 ? 401 : 404, signed.status === 401 ? 'UNAUTHORIZED' : 'NOT_FOUND'));
    const { url } = (await signed.json()) as { url?: unknown };
    if (typeof url !== 'string') return finish(errorResponse(502, 'UNEXPECTED_SHAPE'));
    const file = await fetchStorage(url, { cache: 'no-store' });
    const type = (file.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!file.ok || !isImageType(type)) return finish(errorResponse(404, 'NOT_FOUND'));
    return finish(
      new NextResponse(await file.arrayBuffer(), {
        headers: { 'content-type': type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' },
      }),
    );
  } catch {
    return finish(errorResponse(502, 'UPSTREAM_UNAVAILABLE'));
  }
}
