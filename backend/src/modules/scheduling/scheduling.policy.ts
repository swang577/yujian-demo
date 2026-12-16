import { createHash, timingSafeEqual } from 'node:crypto';
import { shanghaiDay } from '../../core/kernel/security/hash';

export const SLOT_MINUTES = [30, 45, 60, 90] as const;
export type SlotMinutes = (typeof SLOT_MINUTES)[number];
export const RESOURCE_TYPES = ['court', 'piste', 'coach', 'room'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];
export const HORIZON_DAYS = 14;
export const MAX_RANGE_DAYS = 14;
export const DISPLAY_TIMEZONE = 'Asia/Shanghai';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

export interface TimeRange {
  start: Date;
  end: Date;
}

export interface AvailabilityRuleInput {
  dayOfWeek: number;
  startLocalTime: string;
  endLocalTime: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface AvailabilityExceptionInput {
  localDate: string;
  closed: boolean;
  startLocalTime: string | null;
  endLocalTime: string | null;
}

export interface ContiguousSlot {
  resourceId: string;
  startAt: Date;
  endAt: Date;
}

export function serviceTokenMatches(expected: string, provided: string): boolean {
  if (expected.length === 0) return false;
  const left = createHash('sha256').update(expected).digest();
  const right = createHash('sha256').update(provided).digest();
  return timingSafeEqual(left, right);
}

export function defaultSlotMinutes(_type: ResourceType): SlotMinutes {
  return 60;
}

export function isSlotMinutes(value: number): value is SlotMinutes {
  return SLOT_MINUTES.some((minutes) => minutes === value);
}

export function addCalendarDays(date: string, days: number): string {
  const utc = new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000);
  return utc.toISOString().slice(0, 10);
}

export function calendarDaysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

export function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function dateRangeError(from: string, to: string): 'VALIDATION_FAILED' | 'INVALID_DATE_RANGE' | null {
  if (!isRealDate(from) || !isRealDate(to)) return 'VALIDATION_FAILED';
  const span = calendarDaysBetween(from, to);
  if (span < 0 || span > MAX_RANGE_DAYS) return 'INVALID_DATE_RANGE';
  return null;
}

export function horizonDates(now = new Date()): { today: string; horizon: string; dates: string[] } {
  const today = shanghaiDay(now);
  const horizon = addCalendarDays(today, HORIZON_DAYS);
  const dates: string[] = [];
  for (let offset = 0; offset <= HORIZON_DAYS; offset += 1) dates.push(addCalendarDays(today, offset));
  return { today, horizon, dates };
}

export function mondayZero(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (day + 6) % 7;
}

export function normalizeLocalTime(value: string): string | null {
  const match = TIME_RE.exec(value);
  if (!match) return null;
  return `${match[1]}:${match[2]}:${match[3] ?? '00'}`;
}

export function shanghaiLocalToUtc(date: string, time: string): Date {
  const normalized = normalizeLocalTime(time);
  if (!normalized || !isRealDate(date)) return new Date(NaN);
  return new Date(`${date}T${normalized}+08:00`);
}

export function stepInterval(start: Date, end: Date, slotMinutes: number): TimeRange[] {
  const step = slotMinutes * 60_000;
  const slots: TimeRange[] = [];
  for (let cursor = start.getTime(); cursor + step <= end.getTime(); cursor += step) {
    slots.push({ start: new Date(cursor), end: new Date(cursor + step) });
  }
  return slots;
}

export function slotsAreContiguous(slots: readonly ContiguousSlot[]): boolean {
  if (slots.length === 0) return false;
  const ordered = [...slots].sort((left, right) => left.startAt.getTime() - right.startAt.getTime());
  const resourceId = ordered[0]?.resourceId;
  for (let index = 0; index < ordered.length; index += 1) {
    const slot = ordered[index];
    if (!slot || slot.resourceId !== resourceId) return false;
    const previous = ordered[index - 1];
    if (previous && slot.startAt.getTime() !== previous.endAt.getTime()) return false;
  }
  return true;
}

export function rangesOverlap(left: TimeRange, right: TimeRange): boolean {
  return left.start.getTime() < right.end.getTime() && right.start.getTime() < left.end.getTime();
}

export function openIntervalsForDate(
  date: string,
  rules: readonly AvailabilityRuleInput[],
  exceptions: readonly AvailabilityExceptionInput[],
): TimeRange[] {
  const exception = exceptions.find((item) => item.localDate === date);
  if (exception) {
    if (exception.closed || !exception.startLocalTime || !exception.endLocalTime) return [];
    const start = shanghaiLocalToUtc(date, exception.startLocalTime);
    const end = shanghaiLocalToUtc(date, exception.endLocalTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return [];
    return [{ start, end }];
  }
  const weekday = mondayZero(date);
  const intervals: TimeRange[] = [];
  for (const rule of rules) {
    if (rule.dayOfWeek !== weekday) continue;
    if (date < rule.effectiveFrom) continue;
    if (rule.effectiveTo && date > rule.effectiveTo) continue;
    const start = shanghaiLocalToUtc(date, rule.startLocalTime);
    const end = shanghaiLocalToUtc(date, rule.endLocalTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) continue;
    intervals.push({ start, end });
  }
  return intervals;
}

export function planSlots(input: {
  rules: readonly AvailabilityRuleInput[];
  exceptions: readonly AvailabilityExceptionInput[];
  slotMinutes: number;
  dates: readonly string[];
}): TimeRange[] {
  const byStart = new Map<number, TimeRange>();
  for (const date of input.dates) {
    for (const interval of openIntervalsForDate(date, input.rules, input.exceptions)) {
      for (const slot of stepInterval(interval.start, interval.end, input.slotMinutes)) {
        byStart.set(slot.start.getTime(), slot);
      }
    }
  }
  return [...byStart.values()].sort((left, right) => left.start.getTime() - right.start.getTime());
}

const localParts = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function displayLocal(startAt: Date, endAt: Date): { date: string; start: string; end: string } {
  const start = localClock(startAt);
  const end = localClock(endAt);
  return { date: start.date, start: start.time, end: end.time };
}

function localClock(instant: Date): { date: string; time: string } {
  const parts = localParts.formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00';
  const hour = read('hour') === '24' ? '00' : read('hour');
  return { date: `${read('year')}-${read('month')}-${read('day')}`, time: `${hour}:${read('minute')}` };
}

export function coachUserIdOf(externalRef: unknown): string | null {
  if (!externalRef || typeof externalRef !== 'object') return null;
  const ref = externalRef as { type?: unknown; id?: unknown };
  if (ref.type !== 'user' || typeof ref.id !== 'string' || ref.id.length === 0) return null;
  return ref.id;
}

export function isExclusionViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23P01';
}

/** A customer's name as staff lists show it: the first character only. */
export function maskCustomerName(name: string): string {
  const [first, ...rest] = [...name.trim()];
  return first && rest.length > 0 ? `${first}**` : '**';
}
