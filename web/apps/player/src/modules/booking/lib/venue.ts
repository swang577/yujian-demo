import 'server-only';
import { isUuid } from '@/lib/uuid';
import { RELAY_PATH, relayEnabled } from './mock-relay';

/**
 * The one venue the player site books. The backend has no public venue search and a tenant's
 * location list is staff-only, so the venue is configured here (override with the env vars).
 * Defaults are the local demo venue.
 */
export type BookingVenue = { tenantId: string; locationId: string; name: string; area: string; addressLine: string; sportId: 'badminton' };

const DEMO = {
  tenantId: 'edb27817-c83b-4c19-9e89-8ff0f3212ab4',
  locationId: '2e97b13f-0634-42e1-a6d8-c618ac71eb63',
  name: '静安羽毛球馆（示例）',
  area: '上海 · 静安',
  addressLine: '静安区示例路 1 号',
};

export function bookingVenue(env: Record<string, string | undefined> = process.env): BookingVenue {
  const id = (value: string | undefined, fallback: string) => (isUuid(value) ? value : fallback);
  return {
    tenantId: id(env.BOOKING_VENUE_TENANT_ID, DEMO.tenantId),
    locationId: id(env.BOOKING_VENUE_LOCATION_ID, DEMO.locationId),
    name: env.BOOKING_VENUE_NAME?.trim() || DEMO.name,
    area: env.BOOKING_VENUE_AREA?.trim() || DEMO.area,
    addressLine: env.BOOKING_VENUE_ADDRESS?.trim() || DEMO.addressLine,
    sportId: 'badminton',
  };
}

export type PaymentProvider = 'mock' | 'wechatpay' | 'alipay';

/** The provider this deployment pays with (`PAYMENT_PROVIDER`); only a local environment defaults to the mock. */
export function paymentProvider(env: Record<string, string | undefined> = process.env): PaymentProvider | null {
  const value = env.PAYMENT_PROVIDER?.trim() || (env.APP_ENV === 'local' ? 'mock' : '');
  // the mock confirms a payment without money (the proxy refuses it outside local too)
  if (value === 'mock') return env.APP_ENV === 'local' ? value : null;
  return value === 'wechatpay' || value === 'alipay' ? value : null;
}

/**
 * Where the local mock cashier lives. Only returned for the mock provider in a local environment with a
 * loopback URL. The real adapters answer with app-only payloads, so on the web they stay "coming soon".
 */
export function mockCashierOrigin(env: Record<string, string | undefined> = process.env): string | null {
  if (env.APP_ENV !== 'local' || paymentProvider(env) !== 'mock') return null;
  const raw = env.CHINA_MOCK_URL?.trim() || 'http://127.0.0.1:4600';
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** What the pay button links to: the cashier itself, or this site's relay for a tester on another device. */
export function mockCashierUrl(env: Record<string, string | undefined> = process.env): string | null {
  const origin = mockCashierOrigin(env);
  return origin && relayEnabled(env) ? RELAY_PATH : origin;
}
