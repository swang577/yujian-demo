import { bff } from '@/lib/bff-client';
import { BOOKING_BASE as BASE, bookingsApi, type BookingType } from '@/modules/bookings/lib/api';

export type { BookingType };

export type Channel = 'cash' | 'venue_pos' | 'external_wechat';
export type DeskOrder = { orderId: string; payableFen: number; status: string; holdId: string };

export type Booking = { id: string; status: string; startAt: string | null; endAt: string | null; totalFen?: number; locationId?: string; coachProfileId?: string; slotIds?: string[]; buyerUserId?: string | null; payMethod?: 'online' | 'member_card' | 'package' | null; forfeitedAt?: string | null; waivedAt?: string | null };

export const frontDeskApi = {
  // POST so the number is never in a browser-visible URL
  lookup: (e164: string) => bff<{ userId: string }>('POST', 'front-desk/customers/lookup', { body: { phone: e164 } }),
  createGuest: (body: { displayName: string; phone: string }, key: string) =>
    bff<{ id: string }>('POST', 'front-desk/guests', { body, idempotencyKey: key }),
  bookLesson: (
    body: { coachProfileId: string; lessonType: 'trial' | 'private'; slotIds: string[]; userId?: string; guestId?: string },
    key: string,
  ) => bff<DeskOrder>('POST', 'front-desk/lesson-bookings', { body, idempotencyKey: key }),
  recordPayment: (orderId: string, body: { channel: Channel; amountFen: number }, key: string, approvalId?: string) =>
    bff<{ status: string }>('POST', `front-desk/orders/${orderId}/offline-payment`, {
      body,
      idempotencyKey: key,
      ...(approvalId ? { headers: { 'x-manager-approval-id': approvalId } } : {}),
    }),
  approve: (body: { orderId: string; amountFen: number }, key: string) =>
    bff<{ approvalId: string }>('POST', 'front-desk/offline-payment-approvals', { body, idempotencyKey: key }),
  classQrCheckIn: (token: string, key: string) =>
    bff<unknown>('POST', 'classes/attendance/check-in', { body: { token }, idempotencyKey: key }),
  lessonQrCheckIn: (bookingId: string, token: string, key: string) =>
    bff<{ status: string }>('POST', `coaching/lesson-bookings/${bookingId}/check-in`, { body: { token }, idempotencyKey: key }),
  booking: (type: BookingType, id: string) => bff<Booking>('GET', `${BASE[type]}/${id}`),
  checkInBooking: (type: BookingType, id: string, key: string) =>
    type === 'court_booking'
      ? bff<{ status?: string }>('POST', `${BASE[type]}/${id}/check-in`, { body: {}, idempotencyKey: key })
      : bff<{ status?: string }>('POST', 'front-desk/check-in', { body: { targetType: type, targetId: id }, idempotencyKey: key }),
  overrideBooking: (type: BookingType, id: string, reason: string, key: string) =>
    bff<unknown>('POST', `${BASE[type]}/${id}/check-in/override`, { body: { reason }, idempotencyKey: key }),
  cancellationQuote: bookingsApi.cancellationQuote,
  waive: bookingsApi.waive,
  cancelBooking: bookingsApi.cancel,
  /** The customer's booking QR text. The token is the authorisation; no booking id is needed. */
  courtCheckIn: (token: string, key: string) =>
    bff<{ id: string; status: string }>('POST', 'court-booking/check-in', { body: { token }, idempotencyKey: key }),
};
