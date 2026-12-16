import { addDays, isRealDate, shanghaiToUtcIso, toMinutes } from '@/lib/shanghai';
import type { ScheduleSlot } from './types';

export type BlockInput = { date: string; start: string; end: string; reason: string };
export type BlockErrorCode = 'date' | 'format' | 'order' | 'reason_required' | 'reason_long' | 'overlap_blocked' | 'overlap_taken';
export type BlockCheck = {
  ok: boolean;
  errors: Array<{ field: 'date' | 'start' | 'end' | 'reason' | 'range'; code: BlockErrorCode }>;
  warnings: Array<'outside_horizon'>;
  range?: { startAt: string; endAt: string };
  hours: number;
};

function overlaps(aStart: number, aEnd: number, slot: ScheduleSlot): boolean {
  return aStart < Date.parse(slot.endAt) && Date.parse(slot.startAt) < aEnd;
}

/**
 * Validate a block entered in Shanghai local time and convert it to UTC ISO strings with `Z`
 * (the backend rejects +08:00 offsets). The backend accepts overlapping blocks and has no unblock,
 * so the client refuses an overlap with a known blocked, booked or held slot itself.
 */
export function checkBlock(input: BlockInput, today: string, existing: ScheduleSlot[]): BlockCheck {
  const errors: BlockCheck['errors'] = [];
  const warnings: BlockCheck['warnings'] = [];
  if (!isRealDate(input.date)) errors.push({ field: 'date', code: 'date' });
  const s = toMinutes(input.start);
  const e = toMinutes(input.end);
  if (Number.isNaN(s)) errors.push({ field: 'start', code: 'format' });
  if (Number.isNaN(e)) errors.push({ field: 'end', code: 'format' });
  if (!Number.isNaN(s) && !Number.isNaN(e) && s >= e) errors.push({ field: 'end', code: 'order' });
  const reason = input.reason.trim();
  if (reason.length === 0) errors.push({ field: 'reason', code: 'reason_required' });
  else if (reason.length > 200) errors.push({ field: 'reason', code: 'reason_long' });
  if (errors.length > 0) return { ok: false, errors, warnings, hours: 0 };

  if (input.date < today || input.date > addDays(today, 14)) warnings.push('outside_horizon');
  const startAt = shanghaiToUtcIso(input.date, input.start);
  const endAt = shanghaiToUtcIso(input.date, input.end);
  const a = Date.parse(startAt);
  const b = Date.parse(endAt);
  for (const slot of existing) {
    if (!overlaps(a, b, slot)) continue;
    if (slot.status === 'blocked') errors.push({ field: 'range', code: 'overlap_blocked' });
    else if (slot.status === 'booked' || slot.status === 'held') errors.push({ field: 'range', code: 'overlap_taken' });
  }
  const unique = errors.filter((x, i) => errors.findIndex((y) => y.code === x.code) === i);
  return { ok: unique.length === 0, errors: unique, warnings, range: { startAt, endAt }, hours: (e - s) / 60 };
}
