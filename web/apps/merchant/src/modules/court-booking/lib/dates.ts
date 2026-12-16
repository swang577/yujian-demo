import { addDays, weekdayMon0 } from '@/lib/shanghai';

/** The dates used to read prices back from the grid: first Mon-Fri day and the next Saturday (both inside the 15 day window). */
export function pricingProbeDates(today: string): { weekday: string; saturday: string } {
  const wd = weekdayMon0(today);
  const weekday = wd < 5 ? today : addDays(today, 7 - wd);
  const saturday = addDays(today, (5 - wd + 7) % 7);
  return { weekday, saturday };
}
