import { shanghaiDay } from '../../core/kernel/security/hash';
import {
  addCalendarDays,
  calendarDaysBetween,
  isRealDate,
  normalizeLocalTime,
  shanghaiLocalToUtc,
} from '../scheduling/scheduling.policy';

export const CLASS_HORIZON_DAYS = 90;
export const CLASS_HORIZON_MS = CLASS_HORIZON_DAYS * 24 * 60 * 60 * 1000;
export const CHECKIN_BEFORE_MS = 30 * 60 * 1000;
export const CHECKIN_AFTER_MS = 15 * 60 * 1000;
export const TOKEN_VERSION_MS = 15 * 60 * 1000;
export const TOKEN_TTL_MS = 20 * 60 * 1000;
export const CLASS_TIMEZONE = 'Asia/Shanghai';

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

export interface ClassSchedule {
  freq: 'DAILY' | 'WEEKLY';
  interval: number;
  byDay: number[];
  effectiveFrom: string;
  startLocalTime: string;
  durationMinutes: number;
  until: string | null;
  count: number | null;
  rule: string;
}

export interface ClassOccurrence {
  startsAt: Date;
  endsAt: Date;
}

export function withinClassCheckInWindow(now: Date, startsAt: Date, endsAt: Date): boolean {
  const at = now.getTime();
  return at >= startsAt.getTime() - CHECKIN_BEFORE_MS && at <= endsAt.getTime() + CHECKIN_AFTER_MS;
}

export function horizonEnd(from: Date): Date {
  return new Date(from.getTime() + CLASS_HORIZON_MS);
}

export function classRangeError(from: string, to: string): 'VALIDATION_FAILED' | 'INVALID_DATE_RANGE' | null {
  if (!isRealDate(from) || !isRealDate(to)) return 'VALIDATION_FAILED';
  const span = calendarDaysBetween(from, to);
  if (span < 0 || span > CLASS_HORIZON_DAYS) return 'INVALID_DATE_RANGE';
  return null;
}

export function effectiveFromAllowed(value: string, now: Date): boolean {
  if (!isRealDate(value)) return false;
  const today = shanghaiDay(now);
  return value >= addCalendarDays(today, -1) && value <= addCalendarDays(today, 400);
}

export function composeSchedule(input: {
  rrule: string;
  effectiveFrom: string;
  startLocalTime: string;
  durationMinutes: number;
}): string | null {
  const parsed = parseRrule(input.rrule);
  const time = normalizeLocalTime(input.startLocalTime);
  if (!parsed || !time || !isRealDate(input.effectiveFrom)) return null;
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 15 || input.durationMinutes > 360) return null;
  const byDay = parsed.freq === 'WEEKLY' && parsed.byDay.length === 0 ? [weekdayOf(input.effectiveFrom)] : parsed.byDay;
  const schedule: ClassSchedule = {
    ...parsed,
    byDay,
    effectiveFrom: input.effectiveFrom,
    startLocalTime: time,
    durationMinutes: input.durationMinutes,
    rule: formatRule({ ...parsed, byDay }),
  };
  return serializeSchedule(schedule);
}

export function parseStoredRule(stored: string): ClassSchedule | null {
  const lines = stored
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length !== 3) return null;
  const dt = lines.find((line) => line.startsWith('DTSTART:'));
  const duration = lines.find((line) => line.startsWith('DURATION:PT'));
  const ruleLine = lines.find((line) => line.startsWith('RRULE:'));
  if (!dt || !duration || !ruleLine || !duration.endsWith('M')) return null;
  const stamp = dt.slice('DTSTART:'.length);
  if (!/^\d{8}T\d{6}$/.test(stamp)) return null;
  const effectiveFrom = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
  const startLocalTime = `${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}`;
  const durationMinutes = Number(duration.slice('DURATION:PT'.length, -1));
  const parsed = parseRrule(ruleLine.slice('RRULE:'.length));
  if (!parsed || !isRealDate(effectiveFrom) || !normalizeLocalTime(startLocalTime)) return null;
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 360) return null;
  const byDay = parsed.freq === 'WEEKLY' && parsed.byDay.length === 0 ? [weekdayOf(effectiveFrom)] : parsed.byDay;
  return {
    ...parsed,
    byDay,
    effectiveFrom,
    startLocalTime,
    durationMinutes,
    rule: formatRule({ ...parsed, byDay }),
  };
}

export function expandSchedule(schedule: ClassSchedule, from: Date): ClassOccurrence[] {
  const end = horizonEnd(from);
  const windowDay = shanghaiDay(end);
  const lastDate = schedule.until && schedule.until < windowDay ? schedule.until : windowDay;
  const scanStart = schedule.effectiveFrom > shanghaiDay(from) ? schedule.effectiveFrom : shanghaiDay(from);
  const results: ClassOccurrence[] = [];
  let produced = schedule.count === null ? 0 : countBefore(schedule, scanStart);
  for (let date = scanStart; date <= lastDate; date = addCalendarDays(date, 1)) {
    if (!matches(schedule, date)) continue;
    if (schedule.count !== null && produced >= schedule.count) break;
    produced += 1;
    const startsAt = shanghaiLocalToUtc(date, schedule.startLocalTime);
    if (Number.isNaN(startsAt.getTime())) continue;
    const endsAt = new Date(startsAt.getTime() + schedule.durationMinutes * 60_000);
    if (startsAt >= from && startsAt < end) results.push({ startsAt, endsAt });
  }
  return results;
}

function countBefore(schedule: ClassSchedule, scanStart: string): number {
  if (scanStart <= schedule.effectiveFrom) return 0;
  let produced = 0;
  for (let date = schedule.effectiveFrom; date < scanStart; date = addCalendarDays(date, 1)) {
    if (!matches(schedule, date)) continue;
    produced += 1;
    if (schedule.count !== null && produced >= schedule.count) return produced;
  }
  return produced;
}

function matches(schedule: ClassSchedule, date: string): boolean {
  if (date < schedule.effectiveFrom) return false;
  if (schedule.until && date > schedule.until) return false;
  if (schedule.freq === 'DAILY') {
    const days = calendarDaysBetween(schedule.effectiveFrom, date);
    return days >= 0 && days % schedule.interval === 0;
  }
  if (!schedule.byDay.includes(weekdayOf(date))) return false;
  const weeks = weekIndex(date) - weekIndex(schedule.effectiveFrom);
  return weeks >= 0 && weeks % schedule.interval === 0;
}

function parseRrule(value: string): Omit<ClassSchedule, 'effectiveFrom' | 'startLocalTime' | 'durationMinutes' | 'rule'> | null {
  const text = value.trim();
  if (!text || text.includes('\n') || text.startsWith('DTSTART') || text.startsWith('RRULE:')) return null;
  const parts = text.split(';');
  const seen = new Set<string>();
  let freq: 'DAILY' | 'WEEKLY' | null = null;
  let interval = 1;
  let byDay: number[] = [];
  let until: string | null = null;
  let count: number | null = null;
  for (const part of parts) {
    const split = part.split('=');
    if (split.length !== 2 || !split[0] || split[1] === undefined || split[1].length === 0) return null;
    const key = split[0].toUpperCase();
    if (seen.has(key)) return null;
    seen.add(key);
    const raw = split[1].toUpperCase();
    if (key === 'FREQ') {
      if (raw !== 'DAILY' && raw !== 'WEEKLY') return null;
      freq = raw;
    } else if (key === 'INTERVAL') {
      if (!/^[1-9]\d*$/.test(raw)) return null;
      interval = Number(raw);
      if (interval < 1 || interval > 30) return null;
    } else if (key === 'BYDAY') {
      const codes = raw.split(',');
      if (codes.length === 0 || new Set(codes).size !== codes.length) return null;
      const days: number[] = [];
      for (const code of codes) {
        const index = DAY_CODES.indexOf(code as (typeof DAY_CODES)[number]);
        if (index < 0) return null;
        days.push(index);
      }
      byDay = days.sort((left, right) => left - right);
    } else if (key === 'COUNT') {
      if (!/^[1-9]\d*$/.test(raw)) return null;
      count = Number(raw);
      if (count < 1 || count > 400) return null;
    } else if (key === 'UNTIL') {
      const date = untilDate(raw);
      if (!date) return null;
      until = date;
    } else {
      return null;
    }
  }
  if (!freq) return null;
  if (byDay.length > 0 && freq !== 'WEEKLY') return null;
  return { freq, interval, byDay, until, count };
}

function formatRule(parsed: { freq: 'DAILY' | 'WEEKLY'; interval: number; byDay: number[]; until: string | null; count: number | null }): string {
  const parts = [`FREQ=${parsed.freq}`];
  if (parsed.interval !== 1) parts.push(`INTERVAL=${parsed.interval}`);
  if (parsed.byDay.length > 0) parts.push(`BYDAY=${parsed.byDay.map((day) => DAY_CODES[day]).join(',')}`);
  if (parsed.count !== null) parts.push(`COUNT=${parsed.count}`);
  if (parsed.until) parts.push(`UNTIL=${parsed.until.replace(/-/g, '')}`);
  return parts.join(';');
}

function serializeSchedule(schedule: ClassSchedule): string {
  const stamp = `${schedule.effectiveFrom.replace(/-/g, '')}T${schedule.startLocalTime.replace(/:/g, '')}`;
  return `DTSTART:${stamp}\nDURATION:PT${schedule.durationMinutes}M\nRRULE:${schedule.rule}`;
}

function untilDate(value: string): string | null {
  const date = value.length >= 8 ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : '';
  if (!isRealDate(date)) return null;
  return date;
}

function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function weekIndex(date: string): number {
  const utc = Date.parse(`${date}T00:00:00Z`);
  const day = new Date(utc).getUTCDay();
  const mondayOffset = (day + 6) % 7;
  return Math.floor((utc - mondayOffset * 86_400_000) / (7 * 86_400_000));
}
