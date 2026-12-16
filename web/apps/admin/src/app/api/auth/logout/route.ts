import { expireCookie } from '@/lib/cookie-util';
import {
  ACCESS_COOKIE,
  CHALLENGE_COOKIE,
  CHALLENGE_PATH,
  CSRF_COOKIE,
  REFRESH_COOKIE,
} from '@/lib/cookies';
import { errorResponse, jsonResponse } from '@/lib/route-util';
import { csrfMatches } from '@/lib/cookie-util';

export const runtime = 'nodejs';

/**
 * Clears every admin cookie. There is no backend logout (gap B2), so the token stays valid
 * server-side until its `exp` (at most 15 minutes); no upstream call is made.
 */
export async function POST(request: Request): Promise<Response> {
  if (!csrfMatches(request)) {
    return errorResponse(403, 'CSRF_MISMATCH');
  }
  return jsonResponse({ ok: true }, 200, [
    expireCookie(ACCESS_COOKIE, '/'),
    expireCookie(REFRESH_COOKIE, '/'),
    expireCookie(CHALLENGE_COOKIE, CHALLENGE_PATH, 'Strict'),
    expireCookie(CSRF_COOKIE, '/', 'Lax', false),
  ]);
}
