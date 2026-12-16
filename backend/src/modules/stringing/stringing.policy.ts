import { randomInt } from 'node:crypto';

export const LINE_TYPE = 'stringing';
export const REF_TYPE = 'stringing_order';
export const RLS_ROLE = 'mod_stringing_rls';

export const ADULT_AGE = 18;
export const PAYMENT_HOLD_SECONDS = 15 * 60;
/** An order nobody ever paid for is closed after this long. */
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
/** A hold whose commerce order never got committed is let go after this long. */
export const STALE_HOLD_MS = 10 * 60 * 1000;

/** Wrong or right, this many hand-over attempts per order in the window: a pickup code is not to be guessed. */
export const COLLECT_ATTEMPTS = 10;
export const COLLECT_WINDOW_MS = 15 * 60 * 1000;

export const STATUSES = [
  'awaiting_payment',
  'paid',
  'received',
  'stringing',
  'ready',
  'collected',
  'abandoned',
  'cancelling',
  'cancelled',
] as const;
export type Status = (typeof STATUSES)[number];

/** Paid work that is not finished: what staff can still call off. */
const CANCELLABLE = new Set<Status>(['paid', 'received', 'stringing', 'ready']);

export function cancellable(status: Status): boolean {
  return CANCELLABLE.has(status);
}

export interface CancelTerms {
  actor: 'member' | 'staff' | 'platform';
  workStarted: boolean;
  waive: boolean;
  /** Paid and not yet given back. */
  owedFen: number;
}

/**
 * Before the string is cut the money goes back in full. Afterwards the member cannot cancel, and staff give money back
 * only by waiving. A redone racket counts as started.
 */
export function cancelTerms(terms: CancelTerms): { allowed: false } | { allowed: true; refundFen: number } {
  if (terms.workStarted && terms.actor === 'member') return { allowed: false };
  return { allowed: true, refundFen: !terms.workStarted || terms.waive ? terms.owedFen : 0 };
}

export function tensionAllowed(tension: number, min: number, max: number): boolean {
  return tension >= min && tension <= max;
}

export function addHours(from: Date, hours: number): Date {
  return new Date(from.getTime() + hours * 60 * 60 * 1000);
}

export function addDays(from: Date, days: number): Date {
  return addHours(from, days * 24);
}

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function newPickupCode(): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}
