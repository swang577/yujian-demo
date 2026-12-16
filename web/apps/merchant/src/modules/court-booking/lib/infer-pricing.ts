import { fenToYuanString } from '@/lib/money';
import { toMinutes } from '@/lib/shanghai';
import type { PricingForm } from './pricing-preview';
import { DEFAULT_PRICING, type GridDto, type GridSlot } from './types';

export type InferredPricing = { form: PricingForm; complete: boolean };

const r4 = (n: number) => String(Math.round(n * 10_000) / 10_000);
const minutesOf = (s: GridSlot) => Math.round((Date.parse(s.endAt) - Date.parse(s.startAt)) / 60_000);
const startMin = (s: GridSlot) => toMinutes(s.displayLocal.start);

/** Slots of the first 60-minute court (smallest displayIndex) that has priced, non-blocked slots. */
export function pickCourtSlots(grid: GridDto | null): GridSlot[] {
  if (!grid) return [];
  const courts = [...grid.resources].sort((a, b) => a.displayIndex - b.displayIndex);
  for (const c of courts) {
    const slots = c.slots.filter((s) => s.status !== 'blocked' && s.priceFen !== null && minutesOf(s) === 60);
    if (slots.length > 0) return slots;
  }
  return [];
}

/** Price by slot start minute for the estimate comparison and the server table. */
export function priceByStart(grid: GridDto | null): Map<number, number> {
  const m = new Map<number, number>();
  for (const s of pickCourtSlots(grid)) m.set(startMin(s), s.priceFen!);
  return m;
}

/**
 * No GET for pricing exists (GAP-2), so read it back from grid prices: base = the 17:00 weekday
 * slot, peak = 18:00 / base, promo = the cheaper weekday slots before 18:00 and their window.
 * Anything not inferable keeps its default; the page tells the user to check the values.
 */
export function inferPricing(weekdayGrid: GridDto | null): InferredPricing {
  const form: PricingForm = { base: '', ...DEFAULT_PRICING };
  const prices = priceByStart(weekdayGrid);
  const base = prices.get(17 * 60);
  if (!base) return { form, complete: false };
  form.base = fenToYuanString(base);
  let complete = true;
  const at18 = prices.get(18 * 60);
  if (at18) form.peak = r4(at18 / base);
  else complete = false;
  const cheaper = [...prices.entries()].filter(([m, p]) => m < 18 * 60 && p < base).sort((a, b) => a[0] - b[0]);
  if (cheaper.length > 0) {
    const [firstMin, firstPrice] = cheaper[0]!;
    const same = cheaper.filter(([, p]) => p === firstPrice);
    const lastMin = same[same.length - 1]![0];
    form.promo = r4(firstPrice / base);
    const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
    form.promoStart = hhmm(firstMin);
    form.promoEnd = hhmm(lastMin + 60);
  } else {
    complete = false;
  }
  return { form, complete };
}
