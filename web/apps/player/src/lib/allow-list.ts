/**
 * Proxy allow-list. Anything not matched here is refused before the backend is contacted.
 * Explicitly NOT allowed: admin/*, auth/sms/*, auth/token/*, auth/logout (own routes),
 * consent/dsr/{id}/artifact (streamed by /api/export), consent/members/*, notification devices,
 * media/* (streamed by /api/media), coach and merchant writes, front-desk staff routes,
 * every check-in by token or staff, pricing.
 */
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const SLUG = '[a-z][a-z0-9-]{0,31}';
const DOC = '[a-z][a-z0-9_]{0,47}';
const SEMVER = '\\d+\\.\\d+\\.\\d+';

type Rule = { method: string; pattern: RegExp };

const rule = (method: string, path: string): Rule => ({ method, pattern: new RegExp(`^${path}$`) });

export const ALLOW_LIST: readonly Rule[] = [
  rule('GET', 'auth/me'),
  rule('GET', 'auth/sessions'),
  rule('GET', 'capabilities'),
  rule('GET', 'sports'),
  rule('GET', `sports/${SLUG}`),
  rule('GET', `sports/${SLUG}/schema`),
  rule('GET', `sports/${SLUG}/guide`),
  rule('DELETE', `auth/sessions/${UUID}`),
  rule('POST', `sports/${SLUG}/notify-me`),
  rule('GET', 'profiles/households/mine'),
  rule('GET', `profiles/members/${UUID}`),
  rule('GET', `profiles/members/${UUID}/sports/${SLUG}`),
  rule('POST', 'profiles/households'),
  rule('POST', `profiles/households/${UUID}/members`),
  rule('POST', 'profiles/grants'),
  rule('PATCH', `profiles/members/${UUID}`),
  rule('PUT', `profiles/members/${UUID}/body`),
  rule('PUT', `profiles/members/${UUID}/sports/${SLUG}`),
  rule('DELETE', `profiles/grants/${UUID}`),
  rule('GET', 'consent/status'),
  rule('GET', 'consent/documents/current'),
  rule('GET', `consent/documents/${DOC}/versions/${SEMVER}`),
  rule('POST', 'consent/records'),
  rule('POST', 'consent/guardian/child'),
  rule('POST', 'consent/sensitive'),
  rule('POST', 'consent/withdraw'),
  rule('GET', 'notifications/inbox'),
  // services and community: writes made from the browser (reads happen in server components)
  rule('POST', 'notifications/inbox/read-all'),
  rule('POST', `notifications/inbox/${UUID}/read`),
  rule('PUT', 'notifications/preferences'),
  rule('POST', `classes/sessions/${UUID}/enrollments`),
  rule('POST', 'reviews'),
  rule('POST', 'community/posts'),
  rule('POST', `community/posts/${UUID}/comments`),
  rule('POST', `community/posts/${UUID}/like`),
  rule('POST', `community/posts/${UUID}/save`),
  rule('POST', 'community/reports'),
  rule('POST', 'ai-advisor/sessions'),
  rule('POST', `ai-advisor/sessions/${UUID}/messages`),
  rule('POST', `gear-locker/members/${UUID}/items`),
  rule('PATCH', `gear-locker/items/${UUID}`),
  rule('DELETE', `gear-locker/items/${UUID}`),
  rule('GET', `court-booking/venues/${UUID}/grid`),
  rule('POST', 'court-booking/holds'),
  rule('GET', `court-booking/bookings/${UUID}`),
  rule('POST', `court-booking/bookings/${UUID}/cancel`),
  rule('GET', `court-booking/bookings/${UUID}/check-in-qr`),
  rule('POST', 'court-booking/quote'),
  rule('POST', 'court-booking/bookings'),
  rule('GET', `court-booking/bookings/${UUID}/cancellation-quote`),
  rule('POST', `court-booking/bookings/${UUID}/reschedule`),
  rule('GET', 'member-card/me'),
  rule('GET', 'court-booking/shares/mine'),
  // "my bookings": the signed-in user's own lists
  rule('GET', 'court-booking/bookings'),
  rule('GET', 'coaching/lesson-bookings'),
  rule('GET', 'classes/enrollments'),
  rule('POST', `court-booking/shares/${UUID}/leave`),
  rule('GET', `court-booking/bookings/${UUID}/sharing`),
  rule('POST', `court-booking/bookings/${UUID}/sharing`),
  rule('POST', `court-booking/bookings/${UUID}/sharing/close`),
  rule('POST', `court-booking/bookings/${UUID}/join`),
  rule('POST', `court-booking/bookings/${UUID}/listing`),
  rule('POST', `court-booking/bookings/${UUID}/listing/withdraw`),
  rule('POST', `court-booking/bookings/${UUID}/listing/buy`),
  // shop: the buyer's cart, addresses, checkout, orders and returns
  rule('GET', 'shop/listings'),
  rule('GET', 'shop/cart'),
  rule('PUT', `shop/cart/items/${UUID}`),
  rule('DELETE', `shop/cart/items/${UUID}`),
  rule('POST', 'shop/addresses'),
  rule('DELETE', `shop/addresses/${UUID}`),
  rule('POST', 'shop/checkout/preview'),
  rule('POST', 'shop/checkout'),
  rule('POST', `shop/orders/${UUID}/cancel`),
  rule('POST', `shop/orders/${UUID}/received`),
  rule('POST', `shop/orders/${UUID}/returns`),
  rule('POST', `shop/returns/${UUID}/cancel`),
  // stringing: the member's own orders
  rule('POST', 'stringing/orders'),
  rule('POST', `stringing/orders/${UUID}/cancel`),
  rule('POST', 'feedback'),
  // lesson and trial booking
  rule('POST', 'coaching/lesson-quote'),
  rule('POST', 'coaching/lesson-bookings'),
  rule('GET', `coaching/lesson-bookings/${UUID}/cancellation-quote`),
  rule('POST', `coaching/lesson-bookings/${UUID}/reschedule`),
  rule('GET', `coaching/coaches/${UUID}/slots`),
  rule('POST', 'coaching/lesson-holds'),
  rule('GET', `coaching/lesson-bookings/${UUID}`),
  rule('POST', `coaching/lesson-bookings/${UUID}/cancel`),
  rule('GET', `coaching/lesson-bookings/${UUID}/check-in-qr`),
  rule('POST', 'packages/purchase-quote'),
  rule('POST', `classes/templates/${UUID}/term-enrollments`),
  rule('GET', `classes/sessions/${UUID}/check-in-qr`),
  rule('PATCH', `reviews/${UUID}`),
  rule('DELETE', `reviews/${UUID}`),
  rule('GET', `ai-advisor/sessions/${UUID}/messages`),
  rule('POST', `front-desk/me/guest-link-offers/${UUID}/accept`),
  rule('POST', `front-desk/me/guest-link-offers/${UUID}/decline`),
  // account and data rights
  rule('POST', 'auth/account/deletion/request'),
  rule('POST', 'auth/account/deletion/cancel'),
  rule('POST', 'consent/dsr/export'),
  rule('POST', 'consent/dsr/deletion'),
  rule('GET', `consent/dsr/${UUID}`),
  // casual games: writes only; public and signed-in reads happen in server components
  rule('POST', 'events/games'),
  rule('POST', `events/entries/${UUID}/cancel`),
  rule('POST', `events/${UUID}/cancel`),
  rule('POST', `events/${UUID}/registrations`),
  rule('POST', `events/${UUID}/reports`),
  rule('POST', `events/entries/${UUID}/accept`),
  rule('POST', `events/entries/${UUID}/decline`),
  // partner codes travel in the body; the BFF puts them in the backend path (lib/invite-proxy.ts)
  rule('POST', 'events/invite-preview'),
  rule('POST', 'events/invite-accept'),
  // rankings: the guardian's listing choice is the only browser write
  rule('PUT', `rankings/members/${UUID}/listing`),
  rule('GET', 'orders'),
  rule('POST', 'orders'),
  rule('GET', `orders/${UUID}`),
  rule('POST', `orders/${UUID}/cancel`),
  rule('POST', `orders/${UUID}/payments`),
];

export const ALLOWED_QUERY = new Set(['limit', 'cursor', 'lang', 'sportId', 'tenantId', 'date', 'status', 'memberId', 'from', 'to', 'productId', 'scope']);

export type MatchResult = 'ok' | 'not_found' | 'method_not_allowed';

/** A segment that could climb or smuggle a separator is refused outright. */
export function segmentsAreSafe(segments: readonly string[]): boolean {
  if (segments.length === 0) return false;
  return segments.every((segment) => {
    if (!segment || segment === '.' || segment === '..') return false;
    if (/[\\/]/.test(segment)) return false;
    if (/%2e|%2f|%5c|%00/i.test(segment)) return false;
    if (/[\p{Cc}]/u.test(segment)) return false;
    return true;
  });
}

export function matchAllowList(method: string, segments: readonly string[]): MatchResult {
  if (!segmentsAreSafe(segments)) return 'not_found';
  const path = segments.join('/');
  const known = ALLOW_LIST.filter((r) => r.pattern.test(path));
  if (known.length === 0) return 'not_found';
  return known.some((r) => r.method === method.toUpperCase()) ? 'ok' : 'method_not_allowed';
}

export function queryIsAllowed(search: URLSearchParams): boolean {
  for (const key of search.keys()) {
    if (!ALLOWED_QUERY.has(key)) return false;
  }
  return true;
}
