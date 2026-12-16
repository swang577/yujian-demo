import type { PoolClient } from 'pg';
import { ApiException } from '../../core/kernel/http/api.exception';
import { checkShape, checkTimes, insertDivision, publicVenueOf } from './events.create';
import type { EventInput, EventPatch } from './events.dto';
import { lockDivisions } from './events.engine';
import { HOUR_MS, SCHEDULE_NOTICE_MS } from './events.policy';
import { EVENT_COLUMNS, type DivisionRow, type EventRow } from './events.rows';
import { asPublic, asTenant } from './events.tx';

type DivisionInput = EventInput['divisions'][number] & { id?: string };

function refuseField(field: string): never {
  throw new ApiException(409, 'EVENT_NOT_EDITABLE', field);
}

function asInput(row: DivisionRow): DivisionInput & { id: string } {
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
    feeFen: row.fee_fen,
  };
}

function sameExceptCapacity(a: DivisionInput, b: DivisionInput): boolean {
  const keys = [
    'name',
    'discipline',
    'genderRule',
    'entryUnit',
    'birthDateFrom',
    'birthDateTo',
    'levelMin',
    'levelMax',
    'feeFen',
  ] as const;
  return keys.every((key) => a[key] === b[key]);
}

export interface EditResult {
  event: EventRow;
  /** Time or place moved: entrants should hear about it. */
  moved: boolean;
  /** Divisions that gained room, for waitlist promotion. */
  grown: string[];
}

/**
 * Applies a club's edit to its own draft or published event. The caller holds the event row FOR UPDATE in the tenant's
 * transaction. Before the first signup everything may change; afterwards only title, description, times (until the
 * refund cutoff) and more capacity.
 */
export async function applyEdit(client: PoolClient, event: EventRow, patch: EventPatch, now = new Date()): Promise<EditResult> {
  if (event.creator_type !== 'club' || !['draft', 'published'].includes(event.status) || event.hidden) refuseField('status');
  if (event.status === 'published' && event.ends_at <= now) refuseField('status');
  if (patch.version !== event.version) throw new ApiException(409, 'VERSION_CONFLICT');

  const divisions = (await lockDivisions(client, event.id)).map(asInput);
  const entries = await client.query(`SELECT 1 FROM mod_events.entry WHERE event_id = $1 LIMIT 1`, [event.id]);
  const frozen = entries.rows.length > 0;

  const startsAt = patch.startsAt ? new Date(patch.startsAt) : event.starts_at;
  // A signup window that closed at the start keeps doing so when the start moves.
  const followsStart = event.signup_closes_at.getTime() === event.starts_at.getTime();
  const times = {
    startsAt,
    endsAt: patch.endsAt ? new Date(patch.endsAt) : event.ends_at,
    signupOpensAt: patch.signupOpensAt ? new Date(patch.signupOpensAt) : event.signup_opens_at,
    signupClosesAt: patch.signupClosesAt ? new Date(patch.signupClosesAt) : followsStart ? startsAt : event.signup_closes_at,
  };
  const timesChanged =
    times.startsAt.getTime() !== event.starts_at.getTime() ||
    times.endsAt.getTime() !== event.ends_at.getTime() ||
    times.signupOpensAt.getTime() !== event.signup_opens_at.getTime() ||
    times.signupClosesAt.getTime() !== event.signup_closes_at.getTime();

  const rescheduled =
    times.startsAt.getTime() !== event.starts_at.getTime() || times.endsAt.getTime() !== event.ends_at.getTime();
  const next = {
    kind: patch.kind ?? event.kind,
    venueId: patch.venueId ?? event.venue_id,
    sportId: (patch.sportId ?? event.sport_id) as EventInput['sportId'],
    rated: patch.rated ?? event.rated,
    divisions: patch.divisions ?? divisions,
    refundCutoffHours: patch.refundCutoffHours ?? event.refund_cutoff_hours,
  };

  const grown: string[] = [];
  if (frozen) {
    if (next.kind !== event.kind) refuseField('kind');
    if (next.venueId !== event.venue_id) refuseField('venueId');
    if (next.sportId !== event.sport_id) refuseField('sportId');
    if (next.rated !== event.rated) refuseField('rated');
    if (next.refundCutoffHours !== event.refund_cutoff_hours) refuseField('refundCutoffHours');
    if (timesChanged && now.getTime() >= event.starts_at.getTime() - event.refund_cutoff_hours * HOUR_MS) refuseField('times');
    if (startsAt < event.starts_at && startsAt.getTime() < now.getTime() + SCHEDULE_NOTICE_MS) {
      const charged = await client.query(
        `SELECT 1 FROM mod_events.entry WHERE event_id = $1 AND status <> 'cancelled' AND fee_fen > 0 LIMIT 1`,
        [event.id],
      );
      if (charged.rows.length > 0) refuseField('times');
    }
    if (patch.divisions) {
      if (patch.divisions.length !== divisions.length) refuseField('divisions');
      for (const current of divisions) {
        const wanted = patch.divisions.find((item) => item.id === current.id);
        if (!wanted || !sameExceptCapacity(current, wanted) || wanted.capacity < current.capacity) refuseField('divisions');
        if (wanted.capacity > current.capacity) grown.push(current.id);
      }
    }
  } else {
    const ids = next.divisions.flatMap((item) => (item.id ? [item.id] : []));
    const known = new Set(divisions.map((item) => item.id));
    if (new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new ApiException(400, 'VALIDATION_FAILED', 'divisions');
    }
  }
  checkShape(next, 'club');
  if (timesChanged) checkTimes(times, next.kind, 'club', now);

  if (next.venueId !== event.venue_id || next.sportId !== event.sport_id) {
    await asPublic(client);
    const venue = await publicVenueOf(client, next.venueId);
    await asTenant(client, event.tenant_id);
    if (!venue || venue.tenant_id !== event.tenant_id) throw new ApiException(404, 'VENUE_NOT_FOUND');
    if (!venue.sports.includes(next.sportId)) throw new ApiException(400, 'VALIDATION_FAILED', 'sport');
  }

  const updated = await client.query<EventRow>(
    `UPDATE mod_events.event SET kind = $2, venue_id = $3, sport_id = $4, title = $5, description = $6, rated = $7,
       starts_at = $8, ends_at = $9, signup_opens_at = $10, signup_closes_at = $11, refund_cutoff_hours = $12,
       version = version + 1,
       -- The wall clock, not the transaction's start: every signup committed before this edit must count as earlier.
       schedule_changed_at = CASE WHEN $13 THEN clock_timestamp() ELSE schedule_changed_at END
     WHERE id = $1 RETURNING ${EVENT_COLUMNS}`,
    [
      event.id,
      next.kind,
      next.venueId,
      next.sportId,
      patch.title ?? event.title,
      patch.description ?? event.description,
      next.rated,
      times.startsAt,
      times.endsAt,
      times.signupOpensAt,
      times.signupClosesAt,
      next.refundCutoffHours,
      frozen && rescheduled,
    ],
  );

  // Open club invitations run until signup closes, wherever that now is. Partner codes keep their 72 hours.
  if (times.signupClosesAt.getTime() !== event.signup_closes_at.getTime()) {
    await client.query(
      `UPDATE mod_events.entry AS e SET expires_at = $2 FROM mod_events.registration AS r
       WHERE r.id = e.registration_id AND r.source = 'club' AND e.event_id = $1 AND e.status = 'invited'`,
      [event.id, times.signupClosesAt],
    );
  }

  if (patch.divisions && !frozen) {
    await client.query(`DELETE FROM mod_events.division WHERE event_id = $1`, [event.id]);
    for (const division of patch.divisions) {
      await insertDivision(client, { tenantId: event.tenant_id, eventId: event.id }, division);
    }
  }
  for (const id of grown) {
    const wanted = next.divisions.find((item) => item.id === id);
    await client.query(`UPDATE mod_events.division SET capacity = $2 WHERE id = $1`, [id, wanted?.capacity]);
  }

  const row = updated.rows[0] ?? event;
  return { event: row, moved: timesChanged || next.venueId !== event.venue_id, grown };
}
