import { ApiException } from '../../core/kernel/http/api.exception';

export const MAX_RANGE_DAYS = 92;

export function dateRange(from: string | undefined, to: string | undefined): { from: string; to: string; days: string[] } {
  if (!from || !to || !isDate(from) || !isDate(to)) throw new ApiException(400, 'VALIDATION_FAILED');
  const start = Date.parse(`${from}T00:00:00Z`);
  const count = (Date.parse(`${to}T00:00:00Z`) - start) / 86_400_000 + 1;
  if (count < 1 || count > MAX_RANGE_DAYS) throw new ApiException(400, 'INVALID_DATE_RANGE');
  return { from, to, days: Array.from({ length: count }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10)) };
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
