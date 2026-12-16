import { addDays, dateRange, fromMinutes, toMinutes, weekdayMon0 } from '@/lib/shanghai';
import { HORIZON_DAYS, type ExceptionRow, type Interval, type ScheduleSlot } from './types';

export type Inferred = {
  week: Interval[][];
  exceptions: ExceptionRow[];
  /** Dates that differ from their weekday rule and have several intervals; an exception cannot hold them. */
  unresolved: Array<{ date: string; intervals: Interval[] }>;
  hasSlots: boolean;
  inferred: true;
};

const sig = (list: Interval[]) => list.map((i) => `${i.start}-${i.end}`).join(',');
const minutes = (list: Interval[]) => list.reduce((n, i) => n + toMinutes(i.end) - toMinutes(i.start), 0);

/**
 * The backend has no read for availability rules (GAP-1), so rebuild them from the real slots of
 * the next 15 dates. Any slot status (free, held, booked, blocked) counts as open time.
 * Known limit: a block that sticks out of the opening hours looks like open time.
 */
export function inferWeeklyHours(slots: ScheduleSlot[], today: string, days = HORIZON_DAYS): Inferred {
  const perDate = new Map<string, Array<[number, number]>>();
  for (const s of slots) {
    const start = toMinutes(s.displayLocal.start);
    let end = toMinutes(s.displayLocal.end);
    if (end === 0) end = 1440; // "00:00" as an end means midnight
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    const list = perDate.get(s.displayLocal.date) ?? [];
    list.push([start, end]);
    perDate.set(s.displayLocal.date, list);
  }
  const intervalsOf = (date: string): Interval[] => {
    const sorted = [...(perDate.get(date) ?? [])].sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const [s, e] of sorted) {
      const last = merged[merged.length - 1];
      if (last && s <= last[1]) last[1] = Math.max(last[1], e);
      else merged.push([s, e]);
    }
    return merged.map(([s, e]) => ({ start: fromMinutes(s), end: fromMinutes(e) }));
  };

  const byWeekday: string[][] = Array.from({ length: 7 }, () => []);
  for (const d of dateRange(today, days)) byWeekday[weekdayMon0(d)]!.push(d);

  const week: Interval[][] = [];
  const exceptions: ExceptionRow[] = [];
  const unresolved: Inferred['unresolved'] = [];
  for (let wd = 0; wd < 7; wd++) {
    const dates = byWeekday[wd]!;
    const sets = dates.map((d) => ({ date: d, list: intervalsOf(d) }));
    // Rule = the most common set of intervals; a tie goes to the set with more open minutes.
    const groups = new Map<string, { list: Interval[]; count: number }>();
    for (const s of sets) {
      const g = groups.get(sig(s.list)) ?? { list: s.list, count: 0 };
      g.count += 1;
      groups.set(sig(s.list), g);
    }
    const rule = [...groups.values()].sort((a, b) => b.count - a.count || minutes(b.list) - minutes(a.list))[0]?.list ?? [];
    week.push(rule);
    for (const s of sets) {
      if (sig(s.list) === sig(rule)) continue;
      if (s.list.length === 0) exceptions.push({ date: s.date, closed: true, start: '', end: '', reason: '' });
      else if (s.list.length === 1) exceptions.push({ date: s.date, closed: false, start: s.list[0]!.start, end: s.list[0]!.end, reason: '' });
      else unresolved.push({ date: s.date, intervals: s.list });
    }
  }
  exceptions.sort((a, b) => a.date.localeCompare(b.date));
  unresolved.sort((a, b) => a.date.localeCompare(b.date));
  return { week, exceptions, unresolved, hasSlots: slots.length > 0, inferred: true };
}

export function horizonEnd(today: string, days = HORIZON_DAYS): string {
  return addDays(today, days - 1);
}
