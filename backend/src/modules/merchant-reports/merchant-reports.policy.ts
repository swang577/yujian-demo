import type { StaffRole } from '../../core/tenancy/tenancy.types';
import { shanghaiDay } from '../../core/kernel/security/hash';

export const REPORT_RANGE_DAYS = 366;
export const EXPORTS_PER_HOUR = 10;
export const EXPORT_WINDOW_MS = 60 * 60 * 1000;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const REVENUE_ROLES = new Set<StaffRole>(['owner', 'manager', 'front_desk']);

export interface RevenueRow {
  date: string;
  source: 'platform' | 'front_desk';
  grossFen: number;
  refundFen: number;
  netFen: number;
  originalPaidAt: string | null;
}

/** Cash received onto stored-value cards; shown in the CSV beside order revenue. */
export type TopUpRow = Omit<RevenueRow, 'source'> & { source: 'member_card_topup' };

export const REVENUE_CSV_COLUMNS = ['date', 'source', 'grossFen', 'refundFen', 'netFen', 'originalPaidAt'] as const;

export interface HourSlice {
  date: string;
  hour: number;
  minutes: number;
}

export function canReadRevenue(role: StaffRole): boolean {
  return REVENUE_ROLES.has(role);
}

export function canReadOperations(role: StaffRole): boolean {
  return canReadRevenue(role) || role === 'coach';
}

export function revenueSource(input: {
  linked: boolean;
  metadataSource: string | null;
  provider: string | null;
  paymentMethod: string | null;
}): 'platform' | 'front_desk' {
  if (input.linked) return 'front_desk';
  if (input.metadataSource === 'front_desk') return 'front_desk';
  if (input.provider === 'offline' || input.paymentMethod === 'offline') return 'front_desk';
  return 'platform';
}

export function mergeSource(
  current: 'platform' | 'front_desk' | null,
  incoming: 'platform' | 'front_desk',
): 'platform' | 'front_desk' {
  if (current === 'front_desk') return 'front_desk';
  return incoming;
}

export function businessDate(iso: string): string {
  return shanghaiDay(new Date(iso));
}

export function maskUserId(userId: string | null): string | null {
  if (!userId) return null;
  return userId.slice(-4);
}

export function displayValueFen(sessionBalance: number, priceFen: number, sessionCount: number): number {
  if (sessionCount <= 0 || sessionBalance <= 0 || priceFen < 0) return 0;
  return Math.floor(priceFen / sessionCount) * sessionBalance;
}

export function utilizationRatio(bookedMinutes: number, availableMinutes: number): number | null {
  if (availableMinutes <= 0) return null;
  return round4(bookedMinutes / availableMinutes);
}

export function hoursFromMinutes(minutes: number): number {
  return round4(minutes / 60);
}

export function reportRangeError(from: string | undefined, to: string | undefined): 'VALIDATION_FAILED' | 'INVALID_DATE_RANGE' | null {
  if (!from || !to || !isRealDate(from) || !isRealDate(to)) return 'VALIDATION_FAILED';
  const span = calendarDaysBetween(from, to);
  if (span < 0 || span + 1 > REPORT_RANGE_DAYS) return 'INVALID_DATE_RANGE';
  return null;
}

export function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function sliceSlotHours(start: Date, end: Date): HourSlice[] {
  const slices: HourSlice[] = [];
  let cursor = start.getTime();
  const endMs = end.getTime();
  while (cursor < endMs) {
    const current = new Date(cursor);
    const next = nextShanghaiHour(current).getTime();
    const sliceEnd = Math.min(endMs, next);
    const minutes = (sliceEnd - cursor) / 60_000;
    if (minutes > 0) {
      slices.push({ date: businessDate(current.toISOString()), hour: shanghaiHour(current), minutes });
    }
    if (sliceEnd <= cursor) break;
    cursor = sliceEnd;
  }
  return slices;
}

export function revenueCsv(rows: readonly (RevenueRow | TopUpRow)[]): string {
  const lines = [REVENUE_CSV_COLUMNS.join(',')];
  for (const row of rows) {
    const cells = REVENUE_CSV_COLUMNS.map((column) => csvCell(row[column]));
    lines.push(cells.join(','));
  }
  return `\uFEFF${lines.join('\n')}\n`;
}

export function shanghaiRange(from: string, to: string): { start: Date; end: Date } {
  return {
    start: new Date(`${from}T00:00:00+08:00`),
    end: new Date(`${addDays(to, 1)}T00:00:00+08:00`),
  };
}

function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function shanghaiHour(now: Date): number {
  return new Date(now.getTime() + SHANGHAI_OFFSET_MS).getUTCHours();
}

function nextShanghaiHour(now: Date): Date {
  const shifted = now.getTime() + SHANGHAI_OFFSET_MS;
  const next = Math.floor(shifted / 3_600_000) * 3_600_000 + 3_600_000;
  return new Date(next - SHANGHAI_OFFSET_MS);
}

function calendarDaysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

function addDays(date: string, days: number): string {
  const utc = new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000);
  return utc.toISOString().slice(0, 10);
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
