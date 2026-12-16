/** Quote, pay methods and cancellation shapes (booking-options spec R1-R4). Money is server integer fen. */
export type PayMethod = 'online' | 'member_card' | 'package';
export type Value = { fen: number; sessions: number };
export type PayOption = { payMethod: PayMethod; available: boolean; balanceFen?: number; sessionsAvailable?: number };
export type BookingQuote = {
  totalFen: number;
  freeCancelUntil: string;
  freeCancelStillOpen: boolean;
  blockedReason: string | null;
  payMethods: PayOption[];
};
export type CancellationQuote = {
  cancellable: boolean;
  requiresAcknowledgement: boolean;
  blockedCode?: string;
  freeCancelUntil: string;
  refund: Value;
  forfeit: Value;
  destination: 'original_payment' | 'member_card' | 'package' | null;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isValue = (v: unknown): v is Value => isObj(v) && Number.isInteger(v.fen) && Number.isInteger(v.sessions);

export function isBookingQuote(v: unknown): v is BookingQuote {
  return isObj(v) && Number.isInteger(v.totalFen) && typeof v.freeCancelUntil === 'string' && Array.isArray(v.payMethods);
}
export function isCancellationQuote(v: unknown): v is CancellationQuote {
  return isObj(v) && typeof v.cancellable === 'boolean' && typeof v.requiresAcknowledgement === 'boolean' && isValue(v.refund) && isValue(v.forfeit);
}
