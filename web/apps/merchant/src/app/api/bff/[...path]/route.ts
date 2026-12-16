import { serverBaseUrl } from '@aiyundong/api-client/server';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { loadTenants, loadVenue } from '@/lib/backend';
import { CSRF_COOKIE } from '@/lib/cookies';
import { errorJson, sameToken, withSession, type Session } from '@/lib/session-proxy';

/**
 * Same-origin proxy for the browser. The access token lives in an httpOnly cookie, so the browser
 * never sees it; this handler adds the bearer token, the tenant header and an idempotency key.
 *
 * Allow-list: anchored regexes with the methods each route accepts. `tenants/<id>/...` paths must
 * name the ACTIVE tenant, otherwise the selected tenant header would be used against another tenant.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * `scope` decides which tenant header is sent:
 * - default: the active venue;
 * - 'session': a signed-in user call with no tenant (account, inbox, onboarding, catalogue);
 * - 'applicant': the path tenant, only when it is one of the user's tenants still being onboarded.
 */
type Route = { re: RegExp; methods: string[]; scope?: 'session' | 'applicant' };
const ROUTES: Route[] = [
  // court booking, front desk, scheduling: only the calls the console makes (no player-side holds or offers)
  { re: /^court-booking\/venues\/[^/]+\/grid$/, methods: ['GET'] },
  { re: /^court-booking\/locations\/[^/]+\/pricing$/, methods: ['PUT'] },
  { re: /^court-booking\/bookings\/[^/]+$/, methods: ['GET'] },
  { re: /^court-booking\/bookings\/[^/]+\/(cancel|check-in|check-in\/override|reschedule|reschedule-quote|waive)$/, methods: ['POST'] },
  { re: /^court-booking\/bookings\/[^/]+\/(cancellation-quote|sharing)$/, methods: ['GET'] },
  { re: new RegExp(`^court-booking/venues/${UUID}/(open-shares|listings)$`, 'i'), methods: ['GET'] },
  { re: /^court-booking\/check-in$/, methods: ['POST'] },
  { re: /^front-desk\/day-sheet$/, methods: ['GET'] },
  { re: /^front-desk\/(customers\/lookup|guests|court-bookings|lesson-bookings|offline-payment-approvals|check-in)$/, methods: ['POST'] },
  { re: /^front-desk\/orders\/[^/]+\/offline-payment$/, methods: ['POST'] },
  { re: /^scheduling\/resources$/, methods: ['GET', 'POST'] },
  { re: /^scheduling\/resources\/[^/]+\/schedule$/, methods: ['GET'] },
  { re: /^scheduling\/resources\/[^/]+\/availability-rules$/, methods: ['PUT'] },
  { re: /^scheduling\/resources\/[^/]+\/blocks$/, methods: ['POST'] },
  { re: new RegExp(`^tenants/${UUID}/locations$`, 'i'), methods: ['GET', 'POST'] },
  { re: new RegExp(`^tenants/${UUID}/staff$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^tenants/${UUID}/staff/me$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^tenants/${UUID}/staff/invitations$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^tenants/${UUID}/staff/${UUID}$`, 'i'), methods: ['PATCH'] },
  { re: /^me\/tenants$/, methods: ['GET'] },
  // coaching, classes, packages: only the calls the console makes (no player-side writes such as holds or enrolments)
  { re: /^coaching\/schedule$/, methods: ['GET'] },
  { re: new RegExp(`^coaching/tenants/${UUID}/coaches$`, 'i'), methods: ['GET'] },
  { re: /^coaching\/coaches$/, methods: ['POST'] },
  { re: new RegExp(`^coaching/coaches/${UUID}$`, 'i'), methods: ['PATCH'] },
  { re: new RegExp(`^coaching/coaches/${UUID}/availability$`, 'i'), methods: ['PUT'] },
  { re: new RegExp(`^coaching/coaches/${UUID}/slots$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^coaching/lesson-bookings/${UUID}/(cancel|check-in|check-in/override|reschedule|reschedule-quote|waive)$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^coaching/lesson-bookings/${UUID}/cancellation-quote$`, 'i'), methods: ['GET'] },
  // booking alerts, venue rules, no-shows and the member card
  { re: /^booking-notices\/merchant\/alerts$/, methods: ['GET'] },
  { re: /^booking-notices\/merchant\/alerts\/read$/, methods: ['POST'] },
  { re: new RegExp(`^scheduling/locations/${UUID}/booking-rules$`, 'i'), methods: ['GET', 'PUT'] },
  { re: /^scheduling\/no-shows$/, methods: ['GET'] },
  { re: new RegExp(`^scheduling/no-shows/${UUID}/waive$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^member-card/accounts/${UUID}$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^member-card/accounts/${UUID}/(top-ups|adjustments)$`, 'i'), methods: ['POST'] },
  { re: /^member-card\/closed-accounts$/, methods: ['GET'] },
  // class changes, leave and make-up
  { re: new RegExp(`^classes/sessions/${UUID}/(cancel|reschedule|leave)$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^classes/tenants/${UUID}/templates$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^classes/leaves/${UUID}/make-up$`, 'i'), methods: ['POST'] },
  // stringing: the venue's price list and work queue
  { re: new RegExp(`^stringing/merchant/locations/${UUID}$`, 'i'), methods: ['GET', 'PUT'] },
  { re: new RegExp(`^stringing/merchant/locations/${UUID}/strings$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^stringing/merchant/strings/${UUID}$`, 'i'), methods: ['PATCH'] },
  { re: /^stringing\/merchant\/orders$/, methods: ['GET'] },
  { re: new RegExp(`^stringing/merchant/orders/${UUID}$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^stringing/merchant/orders/${UUID}/(receive|start|ready|collect|abandon|cancel|complaints)$`, 'i'), methods: ['POST'] },
  // pilot tools
  { re: /^member-import\/template$/, methods: ['GET'] },
  { re: /^member-import$/, methods: ['POST'] },
  { re: new RegExp(`^front-desk/customers/${UUID}/members$`, 'i'), methods: ['GET'] },
  { re: /^front-desk\/package-sales$/, methods: ['POST'] },
  { re: new RegExp(`^packages/tenants/${UUID}/products$`, 'i'), methods: ['GET'] },
  { re: /^venue-records\/students$/, methods: ['POST'] },
  { re: /^venue-records\/(dashboard|exports\/(bookings|lesson-deductions))$/, methods: ['GET'] },
  { re: new RegExp(`^venue-records/students/${UUID}/contact-reveal$`, 'i'), methods: ['POST'] },
  { re: /^classes\/sessions$/, methods: ['GET'] },
  { re: /^classes\/templates$/, methods: ['POST'] },
  { re: new RegExp(`^classes/templates/${UUID}$`, 'i'), methods: ['PATCH'] },
  { re: new RegExp(`^classes/sessions/${UUID}/roster$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^classes/sessions/${UUID}/attendance/check-in(/override)?$`, 'i'), methods: ['POST'] },
  { re: /^packages\/products$/, methods: ['POST'] },
  { re: new RegExp(`^packages/members/${UUID}/balances$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^packages/member-packages/${UUID}/adjustments$`, 'i'), methods: ['POST'] },
  { re: /^merchant-reports\/exports\/revenue\.csv$/, methods: ['GET'] },
  { re: new RegExp(`^community/posts/${UUID}$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^community/posts/${UUID}/comments$`, 'i'), methods: ['POST'] },
  { re: /^community\/reports$/, methods: ['POST'] },
  { re: new RegExp(`^coaching/coaches/${UUID}$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^coaching/lesson-bookings/${UUID}$`, 'i'), methods: ['GET'] },
  { re: /^classes\/attendance\/check-in$/, methods: ['POST'] },
  { re: /^profiles\/grants\/mine-as-coach$/, methods: ['GET'] },
  { re: new RegExp(`^profiles/members/${UUID}$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^gear-locker/members/${UUID}/items$`, 'i'), methods: ['GET'] },
  { re: /^community\/posts$/, methods: ['GET', 'POST'], scope: 'session' },
  { re: new RegExp(`^community/posts/${UUID}$`, 'i'), methods: ['DELETE'] },
  { re: new RegExp(`^community/posts/${UUID}/(like|save)$`, 'i'), methods: ['POST'] },
  // club profile and venue directory: the merchant's own published copy
  { re: /^clubs\/me$/, methods: ['GET', 'PUT'] },
  { re: /^clubs\/me\/(publish|unpublish)$/, methods: ['POST'] },
  { re: new RegExp(`^clubs/me/venues/${UUID}$`, 'i'), methods: ['PUT', 'DELETE'] },
  // games and tournaments: the club's own events, drafts, roster, bulk invites and state changes
  { re: /^events\/manage$/, methods: ['GET', 'POST'] },
  { re: /^events\/manage\/students$/, methods: ['GET'] },
  { re: new RegExp(`^events/manage/${UUID}$`, 'i'), methods: ['GET', 'PATCH', 'DELETE'] },
  { re: new RegExp(`^events/manage/${UUID}/bulk-registrations$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^events/manage/${UUID}/roster$`, 'i'), methods: ['GET'] },
  { re: new RegExp(`^events/manage/${UUID}/(publish|cancel|complete)$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^events/manage/entries/${UUID}/remove$`, 'i'), methods: ['POST'] },
  // results and ratings of the club's own events (the backend checks the role)
  { re: new RegExp(`^rankings/manage/events/${UUID}/matches$`, 'i'), methods: ['GET'] },
  { re: /^rankings\/manage\/matches$/, methods: ['POST'] },
  { re: new RegExp(`^rankings/manage/matches/${UUID}$`, 'i'), methods: ['PUT'] },
  { re: new RegExp(`^rankings/manage/matches/${UUID}/void$`, 'i'), methods: ['POST'] },
  { re: new RegExp(`^rankings/manage/events/${UUID}/divisions/${UUID}/placements$`, 'i'), methods: ['PUT'] },
  // signed-in user calls: the operator's own account, never a tenant header
  { re: /^legal-entities$/, methods: ['POST'], scope: 'session' },
  { re: new RegExp(`^legal-entities/${UUID}$`, 'i'), methods: ['PATCH'], scope: 'session' },
  { re: new RegExp(`^legal-entities/${UUID}/merchants$`, 'i'), methods: ['GET'], scope: 'session' },
  { re: /^tenants$/, methods: ['POST'], scope: 'session' },
  { re: /^auth\/me$/, methods: ['GET'], scope: 'session' },
  { re: /^auth\/sessions$/, methods: ['GET'], scope: 'session' },
  { re: new RegExp(`^auth/sessions/${UUID}$`, 'i'), methods: ['DELETE'], scope: 'session' },
  { re: /^notifications\/inbox$/, methods: ['GET'], scope: 'session' },
  { re: /^notifications\/inbox\/read-all$/, methods: ['POST'], scope: 'session' },
  { re: new RegExp(`^notifications/inbox/${UUID}/read$`, 'i'), methods: ['POST'], scope: 'session' },
  { re: /^notifications\/preferences$/, methods: ['GET', 'PUT'], scope: 'session' },
  { re: /^ai-advisor\/disclosure$/, methods: ['GET'], scope: 'session' },
  { re: /^ai-advisor\/sessions$/, methods: ['POST'], scope: 'session' },
  { re: new RegExp(`^ai-advisor/sessions/${UUID}/messages$`, 'i'), methods: ['GET', 'POST'], scope: 'session' },
  { re: /^sports$/, methods: ['GET'], scope: 'session' },
  { re: /^gear-catalog\/(brands|categories|products)$/, methods: ['GET'], scope: 'session' },
  { re: new RegExp(`^gear-catalog/products/${UUID}$`, 'i'), methods: ['GET'], scope: 'session' },
  { re: /^gear-search\/products$/, methods: ['GET'], scope: 'session' },
  { re: /^gear-ratings\/dimensions$/, methods: ['GET'], scope: 'session' },
  { re: new RegExp(`^gear-ratings/products/${UUID}/radar$`, 'i'), methods: ['GET'], scope: 'session' },
  // onboarding a venue that is not verified yet (so it cannot be the active one)
  { re: new RegExp(`^tenants/${UUID}$`, 'i'), methods: ['PATCH'], scope: 'applicant' },
  { re: new RegExp(`^tenants/${UUID}/onboarding/submit$`, 'i'), methods: ['POST'], scope: 'applicant' },
];
const TENANT_PATH = new RegExp(`(?:^|/)tenants/(${UUID})(?:/|$)`, 'i');
const OFFLINE_PAYMENT = new RegExp(`^front-desk/orders/${UUID}/offline-payment$`, 'i');
const UUID_ONLY = new RegExp(`^${UUID}$`, 'i');

// Next has already percent-decoded the segments, so anything outside this set (tab, "?", "#", "%", "/")
// could change the upstream URL once fetch parses it.
function badSegment(segment: string): boolean {
  return !/^[A-Za-z0-9._-]+$/.test(segment) || /^\.+$/.test(segment);
}

/** The browser POSTs the phone so it never sits in a URL; the backend only offers a GET so far. */
const LOOKUP = 'front-desk/customers/lookup';
const STUDENTS = 'venue-records/students';

async function handle(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const target = path.join('/');
  if (path.some(badSegment)) return errorJson(404, 'NOT_FOUND', 'Unknown route');
  const base = new URL(`${serverBaseUrl()}/v1/`);
  const upstreamUrl = new URL(`${serverBaseUrl()}/v1/${target}`);
  if (upstreamUrl.pathname !== `${base.pathname}${target}`) return errorJson(404, 'NOT_FOUND', 'Unknown route');
  upstreamUrl.search = request.nextUrl.search;
  const matches = ROUTES.filter((r) => r.re.test(target));
  if (matches.length === 0) return errorJson(404, 'NOT_FOUND', 'Unknown route');
  const route = matches.find((r) => r.methods.includes(request.method));
  if (!route) return errorJson(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
  const jar = await cookies();
  const mutating = request.method !== 'GET';
  if (mutating && !sameToken(jar.get(CSRF_COOKIE)?.value, request.headers.get('x-csrf-token'))) {
    return errorJson(403, 'CSRF_MISMATCH', 'CSRF token mismatch');
  }
  return withSession(jar, (session) => forward(request, session, route, target, upstreamUrl));
}

async function forward(request: NextRequest, session: Session, route: Route, target: string, upstreamUrl: URL): Promise<NextResponse> {
  const mutating = request.method !== 'GET';
  // `me/tenants` is needed to render the "no venue" and switcher states, so it needs a session but no venue.
  let tenantId: string | undefined;
  const scope = target === 'me/tenants' ? 'session' : route.scope;
  const pathTenant = TENANT_PATH.exec(target)?.[1]?.toLowerCase();
  let applicant: string | undefined;
  // a draft venue also needs its first address before it can be submitted
  if (pathTenant && (scope === 'applicant' || (request.method === 'POST' && target.endsWith('/locations')))) {
    let mine = await loadTenants(session.token);
    if (!mine.ok && mine.reason === 'no_session' && (await session.renew())) mine = await loadTenants(session.token);
    const hit = mine.ok ? mine.tenants.find((t) => t.id.toLowerCase() === pathTenant && t.status !== 'verified') : undefined;
    applicant = hit?.id;
  }
  if (applicant) {
    tenantId = applicant;
  } else if (scope !== 'session') {
    let loaded = await loadVenue(session.token);
    if (!loaded.ok && loaded.reason === 'no_session' && (await session.renew())) loaded = await loadVenue(session.token);
    if (!loaded.ok) {
      return loaded.reason === 'unavailable'
        ? errorJson(502, 'UPSTREAM_UNAVAILABLE', 'Backend unavailable')
        : errorJson(loaded.reason === 'no_session' ? 401 : 403, loaded.reason.toUpperCase(), 'No venue access');
    }
    tenantId = loaded.venue.tenantId;
    if (pathTenant && pathTenant !== tenantId.toLowerCase()) {
      return errorJson(403, 'FORBIDDEN', 'Path tenant is not the active tenant');
    }
    // the tab was rendered for another venue (switched elsewhere): do not act on this one
    const pageTenant = request.headers.get('x-ayd-tenant');
    if (pageTenant && pageTenant.toLowerCase() !== tenantId.toLowerCase()) {
      return errorJson(409, 'TENANT_CHANGED', 'The active venue changed');
    }
  }
  let body = mutating ? await request.text() : undefined;
  let method = request.method;
  if (target === LOOKUP) {
    let phone: unknown;
    try {
      phone = (JSON.parse(body ?? '') as { phone?: unknown }).phone;
    } catch {
      phone = undefined;
    }
    if (typeof phone !== 'string' || !/^\+?\d{6,20}$/.test(phone)) return errorJson(400, 'VALIDATION_FAILED', 'phone required');
    upstreamUrl.search = `?phone=${encodeURIComponent(phone)}`;
    method = 'GET';
    body = undefined;
  }
  if (target === STUDENTS && method === 'POST') {
    let q: unknown;
    let offset: unknown;
    try {
      ({ q, offset } = JSON.parse(body ?? '') as { q?: unknown; offset?: unknown });
    } catch {
      return errorJson(400, 'VALIDATION_FAILED', 'bad body');
    }
    const query = new URLSearchParams();
    if (typeof q === 'string' && q) query.set('q', q.slice(0, 40));
    if (typeof offset === 'number' && Number.isInteger(offset) && offset > 0) query.set('offset', String(offset));
    upstreamUrl.search = query.toString();
    method = 'GET';
    body = undefined;
  }
  const idem = request.headers.get('idempotency-key') ?? crypto.randomUUID();

  const approval = request.headers.get('x-manager-approval-id');
  const approvalId = approval && UUID_ONLY.test(approval) && OFFLINE_PAYMENT.test(target) ? approval : undefined;

  const upstream = await session.call((token) =>
    fetch(upstreamUrl.toString(), {
      method,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
        ...(method !== 'GET' ? { 'content-type': 'application/json', 'idempotency-key': idem } : {}),
        ...(approvalId ? { 'x-manager-approval-id': approvalId } : {}),
      },
      body: body || undefined,
      cache: 'no-store',
    }),
  );
  // bytes, not text(): decoding would drop the UTF-8 BOM that spreadsheet apps need in CSV exports
  const bytes = upstream.status === 204 ? null : await upstream.arrayBuffer();
  const disposition = upstream.headers.get('content-disposition');
  return new NextResponse(bytes, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      ...(disposition ? { 'content-disposition': disposition } : {}),
    },
  });
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
