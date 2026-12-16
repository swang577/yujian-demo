import { displayLocal } from '../scheduling/scheduling.policy';

export const HOLD_TTL_SECONDS = 600;
export const CHECKIN_BEFORE_MS = 30 * 60 * 1000;
export const CHECKIN_AFTER_MS = 15 * 60 * 1000;
export const TOKEN_VERSION_MS = 15 * 60 * 1000;
export const TOKEN_TTL_MS = 20 * 60 * 1000;
export const DEFAULT_SPORT_ID = 'badminton';
export const DEFAULT_PEAK_MULTIPLIER = '1.5000';
export const DEFAULT_PROMO_MULTIPLIER = '0.8000';
export const COURT_AWAITING_USE = { key: 'court.awaiting_use', zh: '待使用', en: 'Ready to use' } as const;

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export interface PricingRule {
  basePriceFenPerHour: number;
  peakMultiplier: string;
  weekdayPromoMultiplier: string;
  weekdayPromoStartLocal: string;
  weekdayPromoEndLocal: string;
}

export function multiplierText(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0 || value > 10) return null;
  const text = value.toFixed(4);
  return /^\d+\.\d{4}$/.test(text) ? text : null;
}

export function clockText(value: string): string | null {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match?.[1] || !match[2]) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] ?? '0');
  if (hour > 23 || minute > 59 || second > 59) return null;
  return `${match[1]}:${match[2]}:${(match[3] ?? '00').padStart(2, '0')}`;
}

export function slotMultiplier(startAt: Date, rule: PricingRule): string {
  const local = displayLocal(startAt, startAt);
  const hour = Number(local.start.slice(0, 2));
  const day = new Date(`${local.date}T00:00:00Z`).getUTCDay();
  if (hour >= 18 || day === 0 || day === 6) return rule.peakMultiplier;
  const clock = clockText(`${local.start}:00`);
  const start = clockText(rule.weekdayPromoStartLocal);
  const end = clockText(rule.weekdayPromoEndLocal);
  if (clock && start && end && day >= 1 && day <= 5 && clock >= start && clock < end) return rule.weekdayPromoMultiplier;
  return '1.0000';
}

export function slotPriceFen(basePriceFenPerHour: number, slotMinutes: number, multiplier: string): number {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(multiplier.trim());
  if (!match?.[1] || slotMinutes <= 0 || basePriceFenPerHour < 0) return Number.NaN;
  const fraction = match[2] ?? '';
  const scale = 10 ** fraction.length;
  const numer = Number(match[1]) * scale + (fraction.length > 0 ? Number(fraction) : 0);
  return Math.round((basePriceFenPerHour * slotMinutes * numer) / (60 * scale));
}

export function withinCheckInWindow(now: Date, startAt: Date): boolean {
  const at = now.getTime();
  const start = startAt.getTime();
  return at >= start - CHECKIN_BEFORE_MS && at <= start + CHECKIN_AFTER_MS;
}

export function courtTitle(locationName: string): string {
  return `订场 · ${locationName}`;
}

export function courtSubtitle(resourceName: string, startAt: Date, endAt: Date): string {
  const local = displayLocal(startAt, endAt);
  const month = Number(local.date.slice(5, 7));
  const day = Number(local.date.slice(8, 10));
  const weekday = new Date(`${local.date}T00:00:00Z`).getUTCDay();
  return `${WEEKDAYS[weekday] ?? ''} ${month}/${day} · ${resourceName} ${local.start}–${local.end}`;
}
