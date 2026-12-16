import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse } from '@/lib/bff';
import { LOCALE_COOKIE, PREFERENCE_MAX_AGE, readableCookieOptions } from '@/lib/cookies';
import { isLocale } from '@/lib/i18n';
import { csrfFailure, readJsonBody } from '@/lib/route-guard';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const blocked = csrfFailure(request);
  if (blocked) return blocked;
  const body = await readJsonBody(request);
  if (!isLocale(body?.locale)) return errorResponse(400, 'VALIDATION_FAILED');
  const response = NextResponse.json({ ok: true });
  response.cookies.set(LOCALE_COOKIE, body.locale, readableCookieOptions(PREFERENCE_MAX_AGE));
  return response;
}
