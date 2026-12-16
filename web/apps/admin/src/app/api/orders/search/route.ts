import { upstream } from '@/lib/admin-api';
import { expireCookie, readCookie } from '@/lib/cookie-util';
import { ACCESS_COOKIE } from '@/lib/cookies';
import { errorResponse, guardJson, jsonResponse } from '@/lib/route-util';

export const runtime = 'nodejs';

const ORDER_NO = /^[A-Za-z0-9_-]{4,64}$/;

/**
 * Order lookup for the refund form, as a POST so a buyer's phone number never appears in a browser URL
 * or this server's access log.
 */
export async function POST(request: Request): Promise<Response> {
  const guarded = await guardJson(request);
  if (!guarded.ok) return guarded.response;
  const token = readCookie(request.headers.get('cookie'), ACCESS_COOKIE);
  if (!token) return errorResponse(401, 'UNAUTHORIZED');

  const text = (key: string) => (typeof guarded.body[key] === 'string' ? (guarded.body[key] as string).trim() : '');
  const term = text('term');
  const digits = term.replace(/[\s-]/g, '');
  const body: Record<string, string | number> = { limit: 20 };
  if (/^(\+86)?1\d{10}$/.test(digits)) body.phone = digits.startsWith('+') ? digits : `+86${digits}`;
  else if (ORDER_NO.test(term)) body.orderNo = term;
  else return errorResponse(400, 'VALIDATION_FAILED');
  if (text('cursor')) body.cursor = text('cursor');

  const result = await upstream('/v1/admin/orders/search', { method: 'POST', body, bearer: token });
  if (!result.ok) {
    return errorResponse(result.status, result.code, result.status === 401 ? [expireCookie(ACCESS_COOKIE, '/')] : []);
  }
  return jsonResponse(result.data);
}
