import { bff } from '@/lib/bff-client';

export type BookingType = 'court_booking' | 'lesson_booking';
export const BOOKING_BASE: Record<BookingType, string> = { court_booking: 'court-booking/bookings', lesson_booking: 'coaching/lesson-bookings' };

export type PayMethod = 'online' | 'member_card' | 'package';
type Value = { fen: number; sessions: number };
export type CancellationQuote = {
  payMethod: PayMethod | null;
  cancellable: boolean;
  requiresAcknowledgement: boolean;
  blockedCode?: string;
  refund: Value;
  forfeit: Value;
  destination: 'original_payment' | 'member_card' | 'package' | null;
};

export const bookingsApi = {
  cancellationQuote: (type: BookingType, id: string) => bff<CancellationQuote>('GET', `${BOOKING_BASE[type]}/${id}/cancellation-quote`),
  cancel: (type: BookingType, id: string, acknowledgeForfeit: boolean, key: string) =>
    bff<unknown>('POST', `${BOOKING_BASE[type]}/${id}/cancel`, { body: acknowledgeForfeit ? { acknowledgeForfeit } : {}, idempotencyKey: key }),
  waive: (type: BookingType, id: string, reason: string, key: string) =>
    bff<unknown>('POST', `${BOOKING_BASE[type]}/${id}/waive`, { body: { reason }, idempotencyKey: key }),
  quoteMove: (type: BookingType, id: string, slotIds: string[]) =>
    bff<{ totalFen: number; originalTotalFen: number; differenceFen: number }>('POST', `${BOOKING_BASE[type]}/${id}/reschedule-quote`, { body: { slotIds } }),
  reschedule: (type: BookingType, id: string, body: { slotIds: string[]; expectedTotalFen?: number }, key: string) =>
    bff<unknown>('POST', `${BOOKING_BASE[type]}/${id}/reschedule`, { body, idempotencyKey: key }),
};
