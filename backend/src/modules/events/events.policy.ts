import { shanghaiDay } from '../../core/kernel/security/hash';
import { ageYears } from '../../core/profiles/age';

export const EVENT_SPORTS = ['badminton', 'fencing'] as const;

export const PUBLIC_READ_LIMIT = 120;
export const PUBLIC_READ_WINDOW_MS = 60_000;
export const SIGNUP_WRITE_LIMIT = 30;
export const SIGNUP_WRITE_WINDOW_MS = 60 * 60 * 1000;
export const REPORT_LIMIT = 5;
export const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_UPCOMING_GAMES = 5;
export const MAX_NEW_GAMES_PER_DAY = 10;

export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
export const INVITE_ATTEMPT_LIMIT = 10;
export const BULK_LIMIT = 30;
export const HOUR_MS = 60 * 60 * 1000;
export const MAX_EVENT_DAYS = { game: 1, tournament: 14 } as const;

export const GAME_MIN_LEAD_MS = 60 * 60 * 1000;
export const GAME_MAX_LEAD_MS = 60 * 24 * 60 * 60 * 1000;
export const CLUB_MAX_LEAD_MS = 365 * 24 * 60 * 60 * 1000;

export const EVENT_LINE_TYPE = 'event_entry';
export const PAYMENT_HOLD_SECONDS = 900;
export const OFFER_TTL_MS = 24 * 60 * 60 * 1000;
/** Paid places may only be moved earlier if this much time is left to cancel. */
export const SCHEDULE_NOTICE_MS = 24 * 60 * 60 * 1000;

export const ADULT_AGE = 18;
export const CONSENT_AGE = 14;

export type EventStatus = 'draft' | 'published' | 'completed' | 'cancelled';
export type EntryStatus = 'invited' | 'pending_payment' | 'confirmed' | 'waitlisted' | 'offered' | 'cancelled';
export type GenderRule = 'open' | 'men' | 'women' | 'mixed';
export type SignupState = 'not_open' | 'open' | 'closed';

/** Statuses that hold one capacity unit. */
export const OCCUPYING: readonly EntryStatus[] = ['invited', 'pending_payment', 'confirmed', 'offered'];

export interface SignupWindow {
  status: EventStatus;
  signup_opens_at: Date;
  signup_closes_at: Date;
  starts_at: Date;
}

export function signupState(event: SignupWindow, now: Date): SignupState {
  if (event.status !== 'published' || now >= event.signup_closes_at || now >= event.starts_at) return 'closed';
  return now < event.signup_opens_at ? 'not_open' : 'open';
}

export interface MemberFacts {
  id: string;
  name: string;
  sex: 'male' | 'female' | 'unspecified';
  dateOfBirth: string;
  status: 'pending_consent' | 'active' | 'archived';
  accountId: string | null;
  guardianId: string;
  consented: boolean;
}

export interface EligibilityRule {
  gender_rule: GenderRule;
  birth_date_from: string | null;
  birth_date_to: string | null;
}

export interface Refusal {
  status: number;
  code: string;
  category?: string;
}

/** Who may act for a member: an adult for their own account, or the household's primary guardian. */
export function actorRefusal(callerId: string, member: MemberFacts, today = shanghaiDay()): Refusal | null {
  if (member.accountId === callerId) {
    return ageYears(member.dateOfBirth, today) < ADULT_AGE ? { status: 403, code: 'GUARDIAN_REQUIRED' } : null;
  }
  return member.guardianId === callerId ? null : { status: 403, code: 'NOT_HOUSEHOLD_GUARDIAN' };
}

/** Membership state and guardian consent. */
export function consentRefusal(member: MemberFacts, today = shanghaiDay()): Refusal | null {
  const under = ageYears(member.dateOfBirth, today) < CONSENT_AGE;
  if (under && (!member.consented || member.status === 'pending_consent')) return { status: 403, code: 'GUARDIAN_CONSENT_REQUIRED' };
  return member.status === 'active' ? null : { status: 409, code: 'MEMBER_NOT_ACTIVE' };
}

export function eligibilityRefusal(member: MemberFacts, rule: EligibilityRule): Refusal | null {
  const sexOk =
    rule.gender_rule === 'open' ||
    (rule.gender_rule === 'men' && member.sex === 'male') ||
    (rule.gender_rule === 'women' && member.sex === 'female') ||
    (rule.gender_rule === 'mixed' && member.sex !== 'unspecified');
  if (!sexOk) return { status: 422, code: 'NOT_ELIGIBLE', category: 'sex' };
  if (
    (rule.birth_date_from && member.dateOfBirth < rule.birth_date_from) ||
    (rule.birth_date_to && member.dateOfBirth > rule.birth_date_to)
  ) {
    return { status: 422, code: 'NOT_ELIGIBLE', category: 'age' };
  }
  return null;
}

/** A mixed pair is one man and one woman. */
export function pairRefusal(first: MemberFacts, second: MemberFacts, rule: EligibilityRule): Refusal | null {
  return rule.gender_rule === 'mixed' && first.sex === second.sex ? { status: 422, code: 'NOT_ELIGIBLE', category: 'sex' } : null;
}

export interface RefundTerms {
  starts_at: Date;
  refund_cutoff_hours: number;
  schedule_changed_at: Date | null;
}

/**
 * A full refund is owed until `refundCutoffHours` before the start. Whoever signed up before the time was moved keeps it
 * until the new start: they never agreed to that time.
 */
export function refundable(event: RefundTerms, signedUpAt: Date, now = new Date()): boolean {
  if (now.getTime() >= event.starts_at.getTime()) return false;
  if (event.schedule_changed_at && signedUpAt <= event.schedule_changed_at) return true;
  return now.getTime() < event.starts_at.getTime() - event.refund_cutoff_hours * HOUR_MS;
}

/** Used for every name shown to someone who is not staff: never the full name, for adults and minors alike. */
export function maskName(name: string): string {
  const characters = [...name.trim()];
  return characters.length <= 1 ? '**' : `${characters[0]}**`;
}

export interface EventCursor {
  startsAt: string;
  id: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeEventCursor(cursor: EventCursor): string {
  return Buffer.from(JSON.stringify([cursor.startsAt, cursor.id]), 'utf8').toString('base64url');
}

export function decodeEventCursor(value: string): EventCursor | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [startsAt, id] = parsed as unknown[];
  if (typeof startsAt !== 'string' || typeof id !== 'string' || !UUID_RE.test(id)) return null;
  if (Number.isNaN(Date.parse(startsAt)) || new Date(startsAt).toISOString() !== startsAt) return null;
  return { startsAt, id };
}
