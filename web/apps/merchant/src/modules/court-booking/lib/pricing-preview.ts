import { parseMultiplier, parseYuanToFen } from '@/lib/money';
import { toMinutes } from '@/lib/shanghai';
import type { PricingBody, PricingConfig } from './types';

export const PEAK_START_HOUR = 18; // fixed in the server code (GAP-11)

/** The server stores multipliers with 4 decimals; mirror that before using them. */
const m4 = (x: number) => Math.round(Number(x.toFixed(4)) * 10_000);

/**
 * ESTIMATE of the server price for one slot (mirrors the server formula, see brief M1 3.5).
 * `weekday` is Monday = 0; `startMinutes` is the slot start in minutes after local midnight
 * (a plain hour 9 is 540). Peak applies from 18:00 and all weekend and beats the weekday promo.
 * The number a customer is charged always comes from the grid `priceFen`, never from here.
 * Integer arithmetic with round-half-up avoids floating point drift.
 */
export function previewPrice(cfg: PricingConfig, weekday: number, startMinutes: number, slotMinutes = 60): number {
  const peak = startMinutes >= PEAK_START_HOUR * 60 || weekday >= 5;
  const promo = !peak && toMinutes(cfg.promoStart) <= startMinutes && startMinutes < toMinutes(cfg.promoEnd);
  const mult = peak ? m4(cfg.peak) : promo ? m4(cfg.promo) : 10_000;
  const num = cfg.baseFen * slotMinutes * mult;
  const den = 60 * 10_000;
  return Math.floor((2 * num + den) / (2 * den));
}

export type PricingForm = { base: string; peak: string; promo: string; promoStart: string; promoEnd: string };
export type PricingErrorField = keyof PricingForm;
export type PricingErrorCode = 'base' | 'base_max' | 'multiplier' | 'time' | 'window';

export function validatePricing(f: PricingForm): {
  ok: boolean;
  errors: Partial<Record<PricingErrorField, PricingErrorCode>>;
  config?: PricingConfig;
  body?: PricingBody;
} {
  const errors: Partial<Record<PricingErrorField, PricingErrorCode>> = {};
  const fen = parseYuanToFen(f.base);
  if (fen === null || fen < 1) errors.base = 'base';
  else if (fen > 10_000_000) errors.base = 'base_max';
  const peak = parseMultiplier(f.peak);
  const promo = parseMultiplier(f.promo);
  if (peak === null) errors.peak = 'multiplier';
  if (promo === null) errors.promo = 'multiplier';
  const s = toMinutes(f.promoStart);
  const e = toMinutes(f.promoEnd);
  if (Number.isNaN(s) || s === 1440) errors.promoStart = 'time';
  if (Number.isNaN(e) || e === 1440) errors.promoEnd = 'time';
  if (!errors.promoStart && !errors.promoEnd && s >= e) errors.promoEnd = 'window';
  if (Object.keys(errors).length > 0 || fen === null || peak === null || promo === null) return { ok: false, errors };
  return {
    ok: true,
    errors,
    config: { baseFen: fen, peak, promo, promoStart: f.promoStart, promoEnd: f.promoEnd },
    // Omitted optional fields reset to server defaults, so all five are always sent.
    body: {
      basePriceFenPerHour: fen,
      peakMultiplier: peak,
      weekdayPromoMultiplier: promo,
      weekdayPromoStartLocal: f.promoStart,
      weekdayPromoEndLocal: f.promoEnd,
    },
  };
}
