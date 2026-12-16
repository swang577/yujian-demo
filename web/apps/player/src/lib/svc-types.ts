/** Shapes and pure helpers for coaches, classes, packages, gear and the locker. Safe on both sides. */
export type Coach = {
  id: string;
  displayName: string | null;
  sportId: string;
  sport: { id: string; nameZh: string | null; nameEn: string | null };
  credential: string;
  yearsExperience: number;
  hourlyRateFen: number;
  districtLabel: string;
  bio: string | null;
  ratingDisplay?: number | null;
  allowedSlotMultiples?: number[];
  weapons?: string[];
};

export const WEAPONS = ['foil', 'epee', 'sabre'] as const;
export type Weapon = (typeof WEAPONS)[number];
export const asWeapon = (value: unknown): Weapon | null => WEAPONS.find((w) => w === value) ?? null;

export type Slot = { id: string; startAt: string; endAt: string; status: string; displayLocal: { date: string; start: string; end: string } };

export type ClassTemplate = {
  id: string;
  tenantId: string;
  name: string;
  sportId: string;
  coachProfileId: string | null;
  capacity: number;
  levelLabel: string | null;
  description: string | null;
  rrule: string | null;
  startLocalTime: string | null;
  durationMinutes: number | null;
  weapon?: string | null;
};

export type ClassSession = { id: string; tenantId: string; templateId: string; startsAt: string; endsAt: string; capacity: number; enrolledCount: number; status: string };

export type LessonPackage = { id: string; tenantId: string; name: string; sessionCount: number; priceFen: number; validityDays: number; sportId: string | null; status: string };

export type Balance = { id: string; productId?: string; name: string; sessionBalance: number; expiresAt: string; status: string };

export type Review = {
  id: string;
  authorAccountId?: string;
  assetIds?: string[];
  status?: string;
  rating: number;
  title: string | null;
  body: string;
  verified: boolean;
  context: { levelLabel?: string; usageDuration?: { unit: string; value: number } } | null;
  publishedAt: string | null;
};

export type ReviewSummary = { averageRating: number | null; count: number };

export type SearchHit = { productId: string; nameZh: string; brandNameZh: string; categoryCode: string; priceFen: number | null; highlight: string | null };

export type Product = {
  id: string;
  sportId: string;
  categoryCode: string;
  brand: { nameZh: string; nameEn: string };
  nameZh: string;
  nameEn: string;
  summaryZh: string | null;
  specs?: Array<{ key: string; value?: unknown; displayZh?: string | null }>;
  variants?: Array<{ id: string; sizeLabel?: string | null; msrpFen?: number | null }>;
};

/** Lowest list price across variants, or null when the catalogue has none. */
export function productPrice(p: Pick<Product, 'variants'>): number | null {
  const prices = (p.variants ?? []).map((v) => v.msrpFen).filter((v): v is number => typeof v === 'number');
  return prices.length > 0 ? Math.min(...prices) : null;
}

export type Radar = { productId: string; scores: Array<{ key: string; labelZh: string; score: number }> };

export type LockerItem = {
  id: string;
  memberId: string;
  productId: string | null;
  externalLabel: string | null;
  sportId: string | null;
  sizeLabel: string | null;
  sinceDate: string;
  usageHours: number;
  healthPercent: number;
  notes: string | null;
};

/** `{ key: [...] }` envelope guard. */
export function listUnder<K extends string, T>(key: K) {
  return (v: unknown): v is Record<K, T[]> => typeof v === 'object' && v !== null && Array.isArray((v as Record<string, unknown>)[key]);
}

export function yuan(fen: number): string {
  const n = fen / 100;
  return `¥${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

/** Seeded coaches have no displayName: the name is the first part of `credential`. */
export function coachName(c: Pick<Coach, 'displayName' | 'credential'>): string {
  return c.displayName?.trim() || c.credential.split(' · ')[0].trim() || c.credential;
}

export function coachTitle(c: Pick<Coach, 'displayName' | 'credential'>): string {
  if (c.displayName?.trim()) {
    const prefix = c.displayName.trim() + ' · ';
    return c.credential.startsWith(prefix) ? c.credential.slice(prefix.length) : c.credential;
  }
  return c.credential.split(' · ').slice(1).join(' · ');
}

export function sportColor(sportId: string | null | undefined): string {
  return sportId === 'badminton' ? '#0B7A5C' : sportId === 'fencing' ? '#17324F' : '#26323F';
}

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Weekday numbers (0 = Sunday) named in a weekly RRULE. */
export function ruleWeekdays(rrule: string | null): number[] {
  const m = /BYDAY=([A-Z,]+)/.exec(rrule ?? '');
  return m ? m[1].split(',').map((d) => BYDAY.indexOf(d)).filter((i) => i >= 0) : [];
}

/** Calendar arithmetic on YYYY-MM-DD strings, independent of the server time zone. */
export function addDays(isoDate: string, n: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function weekdayOf(isoDate: string): number {
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay();
}

export function monthDay(isoDate: string): string {
  return `${isoDate.slice(5, 7)}/${isoDate.slice(8, 10)}`;
}

/** Health bar colour, as in the demo: red under 50, amber under 65, else green. */
export function healthColor(percent: number): string {
  return percent < 50 ? '#D23A2F' : percent < 65 ? '#C77700' : '#1E8A4C';
}

export type RadarAxis = { key: string; label: string; value: number };

/** Ratings arrive already ordered by the dimension set; scores are clamped to the 0-100 chart. */
export function radarAxes(radar: Radar): RadarAxis[] {
  return (radar.scores ?? [])
    .filter((s) => typeof s.score === 'number')
    .map((s) => ({ key: s.key, label: s.labelZh || s.key, value: Math.max(0, Math.min(100, s.score)) }));
}
