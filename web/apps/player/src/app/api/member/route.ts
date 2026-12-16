import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse } from '@/lib/bff';
import { MEMBER_COOKIE, PREFERENCE_MAX_AGE, readableCookieOptions } from '@/lib/cookies';
import { csrfFailure, readJsonBody } from '@/lib/route-guard';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

/** Stores the active-member preference. It is only a hint: the server re-validates it on every read. */
export async function POST(request: NextRequest) {
  const blocked = csrfFailure(request);
  if (blocked) return blocked;
  const body = await readJsonBody(request);
  if (!isUuid(body?.memberId)) return errorResponse(400, 'VALIDATION_FAILED');
  const response = NextResponse.json({ ok: true });
  response.cookies.set(MEMBER_COOKIE, body.memberId, readableCookieOptions(PREFERENCE_MAX_AGE));
  return response;
}
