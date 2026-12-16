import type { Locale } from '@aiyundong/ui';

/** All venue dates and times are Asia/Shanghai (UTC+8, no DST). Never use the host's local zone. */
const DAY = 86_400_000;
const OFFSET_MS = 8 * 3_600_000;

function dateMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

export function todayShanghai(now: Date = new Date()): string {
  return new Date(now.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  return new Date(dateMs(date) + n * DAY).toISOString().slice(0, 10);
}

export function dateRange(from: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(from, i));
}

/** Monday = 0 ... Sunday = 6, the same numbering as the backend `dayOfWeek`. */
export function weekdayMon0(date: string): number {
  return (new Date(dateMs(date)).getUTCDay() + 6) % 7;
}

export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(dateMs(value)).toISOString().slice(0, 10) === value;
}

/** "HH:mm" to minutes; "24:00" is 1440. Returns NaN for anything else. */
export function toMinutes(time: string): number {
  if (time === '24:00') return 1440;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number.NaN;
}

export function fromMinutes(min: number): string {
  if (min === 1440) return '24:00';
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** Shanghai wall clock to a UTC ISO string ending in Z (the backend refuses offsets). 24:00 is next day 00:00. */
export function shanghaiToUtcIso(date: string, time: string): string {
  const min = toMinutes(time);
  if (Number.isNaN(min)) throw new Error(`bad time ${time}`);
  return new Date(dateMs(date) + min * 60_000 - OFFSET_MS).toISOString();
}

const ZH_WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const EN_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const EN_MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function weekdayName(index: number, locale: Locale): string {
  return (locale === 'en' ? EN_WEEK : ZH_WEEK)[index]!;
}

export function formatDateLabel(date: string, locale: Locale, withWeekday = true): string {
  const [, m, d] = date.split('-').map(Number);
  const wd = weekdayName(weekdayMon0(date), locale);
  if (locale === 'en') return `${withWeekday ? `${wd} ` : ''}${d} ${EN_MONTH[m! - 1]}`;
  return `${m}月${d}日${withWeekday ? ` ${wd}` : ''}`;
}

/** ISO instant to the venue's "HH:mm". */
export function hhmm(iso: string): string {
  return new Date(new Date(iso).getTime() + OFFSET_MS).toISOString().slice(11, 16);
}

/** ISO instant to "M月D日 周X HH:mm" (or the English form). */
export function formatInstant(iso: string, locale: Locale): string {
  return `${formatDateLabel(todayShanghai(new Date(iso)), locale)} ${hhmm(iso)}`;
}
