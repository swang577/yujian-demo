import { fetchStorage } from '@aiyundong/api-client/storage';
import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse } from '@/lib/bff';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '@/lib/cookies';
import { parseApiError } from '@/lib/errors';
import { MAX_IMAGE_BYTES, isImageType } from '@/lib/media';
import { readCapped } from '@/lib/read-capped';
import { csrfFailure } from '@/lib/route-guard';
import { authedBackend } from '@/lib/upstream';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

const POLL_MS = 500;
const POLL_LIMIT = 16;

/**
 * Image upload for posts and reviews. The presigned storage URL is another origin, which the CSP
 * blocks on purpose, so the bytes pass through here: intent, PUT, complete, wait for processing.
 */
export async function POST(request: NextRequest) {
  const blocked = csrfFailure(request);
  if (blocked) return blocked;
  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!isImageType(type)) return errorResponse(415, 'UNSUPPORTED_MEDIA_TYPE');
  if (Number(request.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return errorResponse(413, 'IMAGE_TOO_LARGE');
  if (!request.cookies.get(ACCESS_COOKIE)?.value && !request.cookies.get(REFRESH_COOKIE)?.value) return errorResponse(401, 'UNAUTHORIZED');
  const bytes = await readCapped(request, MAX_IMAGE_BYTES);
  if (!bytes) return errorResponse(413, 'IMAGE_TOO_LARGE');
  if (bytes.byteLength === 0) return errorResponse(400, 'VALIDATION_FAILED');

  const { call, finish } = authedBackend(request);
  const relay = async (res: Response) => {
    const error = parseApiError(await res.json().catch(() => null));
    return finish(errorResponse(res.status, error.code));
  };
  try {
    const intent = await call('media/upload-intents', { method: 'POST', body: { purpose: 'post', contentType: type, byteSize: bytes.byteLength } });
    if (!intent.ok) return relay(intent);
    const { assetId, uploadUrl, uploadHeaders } = (await intent.json()) as { assetId?: unknown; uploadUrl?: unknown; uploadHeaders?: Record<string, string> };
    if (!isUuid(assetId) || typeof uploadUrl !== 'string') return finish(errorResponse(502, 'UNEXPECTED_SHAPE'));
    const put = await fetchStorage(uploadUrl, { method: 'PUT', headers: uploadHeaders, body: bytes, cache: 'no-store' });
    const etag = put.headers.get('etag');
    if (!put.ok || !etag) return finish(errorResponse(502, 'UPLOAD_FAILED'));
    const done = await call(`media/assets/${assetId}/complete`, { method: 'POST', body: { etag } });
    if (!done.ok) return relay(done);
    for (let i = 0; i < POLL_LIMIT; i++) {
      const asset = await call(`media/assets/${assetId}`);
      if (!asset.ok) return relay(asset);
      const { status } = (await asset.json()) as { status?: string };
      if (status === 'usable') return finish(NextResponse.json({ assetId }));
      if (status === 'rejected' || status === 'deleted') return finish(errorResponse(409, 'ASSET_REJECTED'));
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    // Still being checked: it cannot be attached yet, so say so rather than hand back the id.
    return finish(errorResponse(409, 'ASSET_NOT_USABLE'));
  } catch {
    return finish(errorResponse(502, 'UPSTREAM_UNAVAILABLE'));
  }
}
