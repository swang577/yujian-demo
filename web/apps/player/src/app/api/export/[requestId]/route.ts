import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse } from '@/lib/bff';
import { authedBackend } from '@/lib/upstream';
import { backendUrl } from '@/lib/cookies';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

/**
 * Downloads a finished data export. The signed artifact link stays on the server: the browser only
 * sends the request id, and the request is read with the viewer's own session first.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await params;
  if (!isUuid(requestId)) return errorResponse(404, 'NOT_FOUND');
  const { call, finish } = authedBackend(request);
  try {
    const read = await call(`consent/dsr/${requestId}`);
    if (!read.ok) return finish(errorResponse(read.status, read.status === 401 ? 'UNAUTHORIZED' : read.status === 502 ? 'UPSTREAM_UNAVAILABLE' : 'NOT_FOUND'));
    const { artifactUrl } = (await read.json()) as { artifactUrl?: unknown };
    const expected = `/v1/consent/dsr/${requestId}/artifact?`;
    if (typeof artifactUrl !== 'string' || !artifactUrl.startsWith(expected)) return finish(errorResponse(404, 'NOT_FOUND'));
    const file = await fetch(`${backendUrl()}${artifactUrl}`, { cache: 'no-store' });
    if (!file.ok) return finish(errorResponse(404, 'NOT_FOUND'));
    return finish(
      new NextResponse(await file.arrayBuffer(), {
        headers: {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="my-data-${requestId.slice(0, 8)}.zip"`,
          'cache-control': 'no-store',
        },
      }),
    );
  } catch {
    return finish(errorResponse(502, 'UPSTREAM_UNAVAILABLE'));
  }
}
