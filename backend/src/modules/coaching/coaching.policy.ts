import { displayLocal } from '../scheduling/scheduling.policy';

export const HOLD_TTL_SECONDS = 600;
export const HOLD_LIMIT_PER_HOUR = 20;
export const CHECKIN_BEFORE_MS = 30 * 60 * 1000;
export const CHECKIN_AFTER_MS = 15 * 60 * 1000;
export const TOKEN_VERSION_MS = 15 * 60 * 1000;
export const TOKEN_TTL_MS = 20 * 60 * 1000;
export const LESSON_AWAITING = { key: 'lesson.awaiting', zh: '待上课', en: 'Scheduled' } as const;

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export type LessonType = 'trial' | 'private';

export function isLessonType(value: string): value is LessonType {
  return value === 'trial' || value === 'private';
}

export function trialPriceFen(hourlyRateFen: number): number {
  return Math.floor(hourlyRateFen * 0.5);
}

export function privateSlotPriceFen(hourlyRateFen: number, slotMinutes: number): number {
  return Math.round((hourlyRateFen * slotMinutes) / 60);
}

export function lessonPriceFen(lessonType: LessonType, hourlyRateFen: number, slotMinutes: readonly number[]): number {
  if (lessonType === 'trial') return trialPriceFen(hourlyRateFen);
  return slotMinutes.reduce((sum, minutes) => sum + privateSlotPriceFen(hourlyRateFen, minutes), 0);
}

export function withinLessonCheckInWindow(now: Date, earliestStart: Date, latestEnd: Date): boolean {
  const at = now.getTime();
  return at >= earliestStart.getTime() - CHECKIN_BEFORE_MS && at <= latestEnd.getTime() + CHECKIN_AFTER_MS;
}

export function lessonTitle(lessonType: LessonType, coachName: string): string {
  const label = lessonType === 'trial' ? '体验课' : '私教';
  return `${label} · ${coachName}`;
}

export function lessonSubtitle(coachName: string, startAt: Date, endAt: Date): string {
  const local = displayLocal(startAt, endAt);
  const month = Number(local.date.slice(5, 7));
  const day = Number(local.date.slice(8, 10));
  const weekday = new Date(`${local.date}T00:00:00Z`).getUTCDay();
  return `${WEEKDAYS[weekday] ?? ''} ${month}/${day} · ${coachName} ${local.start}–${local.end}`;
}

export function withRating<T extends Record<string, unknown>>(
  body: T,
  includeRating: boolean,
  rating: number | null,
): T {
  if (!includeRating) return body;
  return { ...body, ratingDisplay: rating };
}
