/** Pure rules shared by court and lesson bookings. Server-quoted so a client can show the exact consequence. */
export type PayMethod = 'online' | 'package' | 'member_card';
export type PrepaidMethod = Exclude<PayMethod, 'online'>;
export type BookingRefType = 'court_booking' | 'lesson_booking';

export const DEFAULT_ADVANCE_DAYS = 14;
export const DEFAULT_CUTOFF_HOURS = 24;
export const DEFAULT_NO_SHOW_THRESHOLD = 2;
export const DEFAULT_SUSPENSION_DAYS = 7;
export const NO_SHOW_GRACE_MS = 15 * 60 * 1000;
export const NO_SHOW_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export interface BookingRules {
  advanceDays: number;
  cancelCutoffHours: number;
  maxBookingsPerDay: number | null;
  noShowThreshold: number | null;
  suspensionDays: number;
}

export const DEFAULT_RULES: BookingRules = {
  advanceDays: DEFAULT_ADVANCE_DAYS,
  cancelCutoffHours: DEFAULT_CUTOFF_HOURS,
  maxBookingsPerDay: null,
  noShowThreshold: DEFAULT_NO_SHOW_THRESHOLD,
  suspensionDays: DEFAULT_SUSPENSION_DAYS,
};

export function freeCancelUntil(startAt: Date, cutoffHours: number): Date {
  return new Date(startAt.getTime() - cutoffHours * 60 * 60 * 1000);
}

export function isFreeToCancel(now: Date, startAt: Date, cutoffHours: number): boolean {
  return now.getTime() <= freeCancelUntil(startAt, cutoffHours).getTime();
}

export interface Value {
  fen: number;
  sessions: number;
}

export const NOTHING: Value = { fen: 0, sessions: 0 };

/** What a booking takes from the member: sessions for a package, money otherwise. */
export function securedValue(payMethod: PayMethod, totalFen: number, slotCount: number): Value {
  return payMethod === 'package' ? { fen: 0, sessions: slotCount } : { fen: totalFen, sessions: 0 };
}

export function destinationOf(payMethod: PayMethod): 'original_payment' | 'member_card' | 'package' {
  return payMethod === 'online' ? 'original_payment' : payMethod;
}

export function consequences(payMethod: PayMethod, totalFen: number, slotCount: number) {
  const value = securedValue(payMethod, totalFen, slotCount);
  return {
    charge: value,
    cancelBeforeCutoff: { refund: value, forfeit: NOTHING, destination: destinationOf(payMethod) },
    cancelAfterCutoff: { refund: NOTHING, forfeit: value },
    noShow: { refund: NOTHING, forfeit: value, countsTowardSuspension: true },
  };
}
