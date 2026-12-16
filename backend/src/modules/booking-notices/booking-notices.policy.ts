import { isQuietHours } from '../../core/notifications/notifications.policy';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const EVENING_HOUR = 21;

/** Start minus the lead time; a time in quiet hours moves to 21:00 the evening before them. */
export function reminderDueAt(startAt: Date, leadMinutes: number): Date {
  const raw = new Date(startAt.getTime() - leadMinutes * 60_000);
  if (!isQuietHours(raw)) return raw;
  const local = new Date(raw.getTime() + SHANGHAI_OFFSET_MS);
  const day = local.getUTCHours() < EVENING_HOUR ? local.getUTCDate() - 1 : local.getUTCDate();
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), day, EVENING_HOUR) - SHANGHAI_OFFSET_MS);
}

/** "12月15日 19:00", Shanghai time. */
export function whenText(at: Date): string {
  const local = new Date(at.getTime() + SHANGHAI_OFFSET_MS);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${local.getUTCMonth() + 1}月${local.getUTCDate()}日 ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}
