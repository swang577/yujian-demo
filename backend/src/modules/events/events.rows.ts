import type { EntryStatus, EventStatus, GenderRule } from './events.policy';

export interface EventRow {
  id: string;
  tenant_id: string;
  venue_id: string;
  kind: 'game' | 'tournament';
  sport_id: string;
  title: string;
  description: string;
  rated: boolean;
  starts_at: Date;
  ends_at: Date;
  signup_opens_at: Date;
  signup_closes_at: Date;
  refund_cutoff_hours: number;
  schedule_changed_at: Date | null;
  creator_type: 'player' | 'club';
  creator_user_id: string;
  status: EventStatus;
  hidden: boolean;
  cancel_reason: string | null;
  version: number;
}

export interface DivisionRow {
  id: string;
  tenant_id: string;
  event_id: string;
  name: string;
  discipline: 'singles' | 'doubles';
  gender_rule: GenderRule;
  entry_unit: 'person' | 'pair';
  birth_date_from: string | null;
  birth_date_to: string | null;
  level_min: number | null;
  level_max: number | null;
  capacity: number;
  taken_count: number;
  fee_fen: number;
}

export interface EntryRow {
  id: string;
  tenant_id: string;
  event_id: string;
  division_id: string;
  registration_id: string;
  status: EntryStatus;
}

export const EVENT_COLUMNS = `id, tenant_id, venue_id, kind, sport_id, title, description, rated, starts_at, ends_at,
  signup_opens_at, signup_closes_at, refund_cutoff_hours, creator_type, creator_user_id, status, hidden, cancel_reason, version, schedule_changed_at`;

// Dates come back as text so no time zone can shift a birth date window.
export const DIVISION_COLUMNS = `id, tenant_id, event_id, name, discipline, gender_rule, entry_unit,
  to_char(birth_date_from, 'YYYY-MM-DD') AS birth_date_from, to_char(birth_date_to, 'YYYY-MM-DD') AS birth_date_to,
  level_min, level_max, capacity, taken_count, fee_fen`;

export function divisionView(row: DivisionRow, waitlistCount: number) {
  return {
    id: row.id,
    name: row.name,
    discipline: row.discipline,
    genderRule: row.gender_rule,
    entryUnit: row.entry_unit,
    birthDateFrom: row.birth_date_from,
    birthDateTo: row.birth_date_to,
    levelMin: row.level_min,
    levelMax: row.level_max,
    capacity: row.capacity,
    takenCount: row.taken_count,
    waitlistCount,
    feeFen: row.fee_fen,
  };
}

export function eventView(row: Omit<EventRow, 'creator_user_id' | 'cancel_reason'>) {
  return {
    id: row.id,
    kind: row.kind,
    sportId: row.sport_id,
    title: row.title,
    description: row.description,
    rated: row.rated,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    signupOpensAt: row.signup_opens_at.toISOString(),
    signupClosesAt: row.signup_closes_at.toISOString(),
    refundCutoffHours: row.refund_cutoff_hours,
    creatorType: row.creator_type,
    status: row.status,
    venueId: row.venue_id,
  };
}
