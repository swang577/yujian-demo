import { isRealDate, toMinutes } from '@/lib/shanghai';
import {
  MAX_EXCEPTIONS,
  MAX_INTERVALS_PER_DAY,
  MAX_RULES,
  type AvailabilityBody,
  type ExceptionRow,
  type HoursState,
  type Interval,
} from './types';

export type HoursErrorCode =
  | 'format' // not HH:mm, or 25:00 (the backend answers 500 for that, so it must never be sent)
  | 'order' // start >= end
  | 'overlap'
  | 'too_many_intervals'
  | 'too_many_rules'
  | 'too_many_exceptions'
  | 'date_invalid'
  | 'date_past'
  | 'date_duplicate'
  | 'times_required'
  | 'reason_long';

/** `path` is `week.<day>.<index>`, `exc.<index>`, `rules` or `exceptions`. */
export type HoursError = { path: string; code: HoursErrorCode };
export type HoursWarning = { path: string; code: 'tail' };

export function validIntervalTimes(i: Interval): boolean {
  const s = toMinutes(i.start);
  const e = toMinutes(i.end);
  return !Number.isNaN(s) && s < 1440 && !Number.isNaN(e);
}

export function validateHours(
  state: HoursState,
  today: string,
  slotMinutes = 60,
): { ok: boolean; errors: HoursError[]; warnings: HoursWarning[]; ruleCount: number } {
  const errors: HoursError[] = [];
  const warnings: HoursWarning[] = [];
  let ruleCount = 0;
  state.week.forEach((day, d) => {
    ruleCount += day.length;
    if (day.length > MAX_INTERVALS_PER_DAY) errors.push({ path: `week.${d}`, code: 'too_many_intervals' });
    const good: Array<{ i: number; s: number; e: number }> = [];
    day.forEach((iv, i) => {
      const path = `week.${d}.${i}`;
      if (!validIntervalTimes(iv)) return void errors.push({ path, code: 'format' });
      const s = toMinutes(iv.start);
      const e = toMinutes(iv.end);
      if (s >= e) return void errors.push({ path, code: 'order' });
      good.push({ i, s, e });
      if ((e - s) % slotMinutes !== 0) warnings.push({ path, code: 'tail' });
    });
    good.sort((a, b) => a.s - b.s);
    for (let k = 1; k < good.length; k++) {
      // touching (09-12 and 12-15) is fine; a real overlap is not
      if (good[k]!.s < good[k - 1]!.e) errors.push({ path: `week.${d}.${good[k]!.i}`, code: 'overlap' });
    }
  });
  if (ruleCount > MAX_RULES) errors.push({ path: 'rules', code: 'too_many_rules' });
  if (state.exceptions.length > MAX_EXCEPTIONS) errors.push({ path: 'exceptions', code: 'too_many_exceptions' });
  const seen = new Set<string>();
  state.exceptions.forEach((x, i) => {
    const path = `exc.${i}`;
    if (!isRealDate(x.date)) errors.push({ path, code: 'date_invalid' });
    else if (x.date < today) errors.push({ path, code: 'date_past' });
    if (seen.has(x.date)) errors.push({ path, code: 'date_duplicate' });
    seen.add(x.date);
    if (x.reason.trim().length > 200) errors.push({ path, code: 'reason_long' });
    if (!x.closed) {
      if (!x.start || !x.end) errors.push({ path, code: 'times_required' });
      else if (!validIntervalTimes({ start: x.start, end: x.end })) errors.push({ path, code: 'format' });
      else if (toMinutes(x.start) >= toMinutes(x.end)) errors.push({ path, code: 'order' });
    }
  });
  return { ok: errors.length === 0, errors, warnings, ruleCount };
}

/** dayOfWeek: 0 = Monday ... 6 = Sunday (backend numbering). Replaces everything, so always send both lists. */
export function toAvailabilityBody(state: HoursState, today: string, withExceptions = true): AvailabilityBody {
  const rules = state.week.flatMap((day, d) =>
    day.map((iv) => ({ dayOfWeek: d, startLocalTime: iv.start, endLocalTime: iv.end, effectiveFrom: today, effectiveTo: null })),
  );
  const exceptions = withExceptions
    ? state.exceptions.map((x: ExceptionRow) => {
        const reason = x.reason.trim() || undefined;
        return x.closed
          ? ({ localDate: x.date, closed: true, ...(reason ? { reason } : {}) } as const)
          : ({ localDate: x.date, closed: false, startLocalTime: x.start, endLocalTime: x.end, ...(reason ? { reason } : {}) } as const);
      })
    : [];
  return { rules, exceptions };
}

export function errorAt(errors: HoursError[], path: string): HoursErrorCode | undefined {
  return errors.find((e) => e.path === path)?.code;
}
