import { shortId } from '@/lib/labels';
import type { Locale } from '@/lib/i18n';

export type Coach = {
  id: string;
  displayName: string | null;
  sportId: string;
  credential: string;
  yearsExperience: number;
  hourlyRateFen: number;
  districtLabel: string;
  bio: string | null;
  allowedSlotMultiples: number[];
  weapons?: string[];
};
export type LessonBooking = {
  id: string;
  lessonType: 'trial' | 'private' | string;
  status: 'confirmed' | 'checked_in' | 'cancelled' | string;
  buyerUserId: string | null;
  memberId: string | null;
  /** the student, when the backend sends it */
  memberName?: string | null;
  orderId: string | null;
  slotIds: string[];
  startAt: string | null;
  endAt: string | null;
};
export type CoachSchedule = {
  coaches: Array<{ coachProfileId: string; resourceId: string | null; displayName: string | null; bookings: LessonBooking[] }>;
};
export type FreeSlot = { id: string; startAt: string; endAt: string; status?: string };

/** The API has no coach display name yet, so fall back to the credential line. */
export function coachName(c: { id: string; displayName: string | null; credential?: string }, locale: Locale): string {
  return c.displayName?.trim() || c.credential || `${locale === 'en' ? 'Coach' : '教练'} · ${shortId(c.id)}`;
}
