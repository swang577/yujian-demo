import { fetchStorage } from '@aiyundong/api-client/storage';
import { serverBaseUrl } from '@aiyundong/api-client/server';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { CSRF_COOKIE } from '@/lib/cookies';
import { errorJson, sameToken, withSession } from '@/lib/session-proxy';

export const runtime = 'nodejs';

const PURPOSES = ['post', 'id_document'];
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Upload through the server: intent, PUT to storage, complete. The browser never talks to the
 * storage host, so the CSP stays same-origin only.
 */
export async function POST(request: NextRequest) {
  const jar = await cookies();
  if (!sameToken(jar.get(CSRF_COOKIE)?.value, request.headers.get('x-csrf-token'))) {
    return errorJson(403, 'CSRF_MISMATCH', 'CSRF token mismatch');
  }
  // refuse before buffering; the slack covers the multipart envelope
  if (Number(request.headers.get('content-length')) > MAX_BYTES + 64 * 1024) return errorJson(413, 'PAYLOAD_TOO_LARGE', 'Too large');
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const purpose = String(form?.get('purpose') ?? '');
  if (!(file instanceof Blob) || !PURPOSES.includes(purpose)) return errorJson(400, 'VALIDATION_FAILED', 'file and purpose required');
  if (!TYPES.includes(file.type)) return errorJson(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported type');
  if (file.size === 0 || file.size > MAX_BYTES) return errorJson(413, 'PAYLOAD_TOO_LARGE', 'Too large');
  const bytes = await file.arrayBuffer();

  const post = (token: string, path: string, body: unknown) =>
    fetch(`${serverBaseUrl()}/v1/media/${path}`, {
      method: 'POST',
      headers: { accept: 'application/json', authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify(body),
      cache: 'no-store',
    });

  return withSession(jar, async (session) => {
    const json = { 'content-type': 'application/json' };
    const upstream = await session.call((token) => post(token, 'upload-intents', { purpose, contentType: file.type, byteSize: file.size }));
    if (!upstream.ok) return new NextResponse(await upstream.text(), { status: upstream.status, headers: json });
    const intent = (await upstream.json()) as { assetId: string; uploadUrl: string; uploadHeaders: Record<string, string> };
    const put = await fetchStorage(intent.uploadUrl, { method: 'PUT', headers: intent.uploadHeaders, body: bytes, cache: 'no-store' }).catch(() => null);
    if (!put?.ok) return errorJson(502, 'UPLOAD_FAILED', 'Storage could not take the upload');
    const complete = await session.call((token) => post(token, `assets/${intent.assetId}/complete`, { etag: put.headers.get('etag') ?? 'unknown' }));
    if (!complete.ok) return new NextResponse(await complete.text(), { status: complete.status, headers: json });
    const info = await fetch(`${serverBaseUrl()}/v1/media/assets/${intent.assetId}`, {
      headers: { accept: 'application/json', authorization: `Bearer ${session.token}` },
      cache: 'no-store',
    });
    const status = info.ok ? ((await info.json()) as { status?: string }).status ?? 'processing' : 'processing';
    return NextResponse.json({ assetId: intent.assetId, status }, { status: 201 });
  });
}
