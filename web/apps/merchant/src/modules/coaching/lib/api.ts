import { bff } from '@/lib/bff-client';
import type { Coach, FreeSlot } from './types';

export type CoachBody = {
  sportId: string;
  credential: string;
  yearsExperience: number;
  hourlyRateFen: number;
  districtLabel: string;
  bio: string | null;
  /** fencing only; an empty list clears them */
  weapons: string[];
};
export type AvailabilityBody = {
  locationId: string;
  slotMinutes: number;
  rules: Array<{ dayOfWeek: number; startLocalTime: string; endLocalTime: string; effectiveFrom: string }>;
};

export const coachingApi = {
  createCoach: (body: CoachBody & { staffMembershipId: string }, key: string) =>
    bff<{ id: string }>('POST', 'coaching/coaches', { body, idempotencyKey: key }),
  patchCoach: (id: string, body: Partial<CoachBody>, key: string) =>
    bff<{ id: string }>('PATCH', `coaching/coaches/${id}`, { body, idempotencyKey: key }),
  saveAvailability: (id: string, body: AvailabilityBody, key: string) =>
    bff<{ coachProfileId: string }>('PUT', `coaching/coaches/${id}/availability`, { body, idempotencyKey: key }),
  get: (id: string) => bff<Coach>('GET', `coaching/coaches/${id}`),
  slots: (id: string, date: string) => bff<{ slots: FreeSlot[] }>('GET', `coaching/coaches/${id}/slots?from=${date}&to=${date}`),
  checkIn: (bookingId: string, key: string) =>
    bff<{ status: string }>('POST', `coaching/lesson-bookings/${bookingId}/check-in`, { body: {}, idempotencyKey: key }),
  override: (bookingId: string, reason: string, key: string) =>
    bff<{ status: string }>('POST', `coaching/lesson-bookings/${bookingId}/check-in/override`, { body: { reason }, idempotencyKey: key }),
};
