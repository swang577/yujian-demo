import { upstream } from '@/lib/admin-api';
import { expireCookie, readCookie } from '@/lib/cookie-util';
import { ACCESS_COOKIE } from '@/lib/cookies';
import { isUuid } from '@/lib/forms';
import { errorResponse, guardJson, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

/**
 * User search as a POST so a phone number never appears in a browser URL or this server's access log.
 * The backend only offers a GET with a query string.
 */
export async function POST(request: Request): Promise<Response> {
  const guarded = await guardJson(request);
  if (!guarded.ok) return guarded.response;
  const token = readCookie(request.headers.get('cookie'), ACCESS_COOKIE);
  if (!token) return errorResponse(401, 'UNAUTHORIZED');

  const text = (key: string) => (typeof guarded.body[key] === 'string' ? (guarded.body[key] as string).trim() : '');
  const query = new URLSearchParams({ limit: '20' });
  const term = text('term');
  if (term) {
    const digits = term.replace(/[\s-]/g, '');
    if (isUuid(term)) query.set('userId', term);
    else if (/^(\+86)?1\d{10}$/.test(digits)) query.set('phone', digits.startsWith('+') ? digits : `+86${digits}`);
    else return errorResponse(400, 'VALIDATION_FAILED');
  }
  if (text('cursor')) query.set('cursor', text('cursor'));

  const result = await upstream(`/v1/admin/users?${query}`, { bearer: token });
  if (!result.ok) {
    return errorResponse(result.status, result.code, result.status === 401 ? [expireCookie(ACCESS_COOKIE, '/')] : []);
  }
  return jsonResponse(result.data);
}
