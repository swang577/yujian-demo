import type { PoolClient } from 'pg';
import type { EventBus } from '../../core/kernel/events/event-bus';
import { loadMembers } from './events.members';
import { INVITE_TTL_MS, OCCUPYING, OFFER_TTL_MS, PAYMENT_HOLD_SECONDS, consentRefusal, eligibilityRefusal, signupState, type EntryStatus, type MemberFacts } from './events.policy';
import { DIVISION_COLUMNS, EVENT_COLUMNS, type DivisionRow, type EventRow } from './events.rows';

/*
 * Every change to taken_count or the waitlist goes through here, inside one transaction that locks the event row first
 * and then its divisions in id order. The CHECK on taken_count is the last guard.
 */

export async function lockEvent(client: PoolClient, eventId: string, mode: 'SHARE' | 'UPDATE'): Promise<EventRow | undefined> {
  const result = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM mod_events.event WHERE id = $1 FOR ${mode}`, [eventId]);
  return result.rows[0];
}

export async function lockDivisions(client: PoolClient, eventId: string, ids?: readonly string[]): Promise<DivisionRow[]> {
  const result = await client.query<DivisionRow>(
    `SELECT ${DIVISION_COLUMNS} FROM mod_events.division
     WHERE event_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
     ORDER BY id FOR UPDATE`,
    [eventId, ids ?? null],
  );
  return result.rows;
}

export async function entryUserIds(client: PoolClient, entryId: string): Promise<string[]> {
  const result = await client.query<{ user_id: string }>(
    `SELECT r.owner_user_id AS user_id FROM mod_events.entry AS e
       JOIN mod_events.registration AS r ON r.id = e.registration_id WHERE e.id = $1
     UNION
     SELECT p.user_id FROM mod_events.entry_player AS p WHERE p.entry_id = $1 AND p.user_id IS NOT NULL
     UNION
     SELECT h.primary_guardian_account_id FROM mod_events.entry_player AS p
       JOIN core_profiles.members AS m ON m.id = p.member_id
       JOIN core_profiles.households AS h ON h.id = m.household_id
     WHERE p.entry_id = $1 AND m.date_of_birth > current_date - interval '18 years'`,
    [entryId],
  );
  return result.rows.map((row) => row.user_id);
}

async function publishEntry(
  client: PoolClient,
  bus: EventBus,
  name: 'events.entry_confirmed' | 'events.entry_cancelled' | 'events.entry_invited' | 'events.entry_offered',
  event: EventRow,
  entry: { id: string; division_id: string },
): Promise<void> {
  await bus.publish(
    name,
    {
      entryId: entry.id,
      eventId: event.id,
      divisionId: entry.division_id,
      tenantId: event.tenant_id,
      userIds: await entryUserIds(client, entry.id),
      occurredAt: new Date().toISOString(),
    },
    client,
  );
}

export async function confirmationPublished(
  client: PoolClient,
  bus: EventBus,
  event: EventRow,
  entry: { id: string; division_id: string },
): Promise<void> {
  await publishEntry(client, bus, 'events.entry_confirmed', event, entry);
}

export async function invitationPublished(
  client: PoolClient,
  bus: EventBus,
  event: EventRow,
  entry: { id: string; division_id: string },
): Promise<void> {
  await publishEntry(client, bus, 'events.entry_invited', event, entry);
}

/** A paid place is free for this household: 24 h to pay, never past signup close. */
export function offerDeadline(event: Pick<EventRow, 'signup_closes_at'>, now = new Date()): Date {
  return new Date(Math.min(now.getTime() + OFFER_TTL_MS, event.signup_closes_at.getTime()));
}

export function holdDeadline(now = new Date()): Date {
  return new Date(now.getTime() + PAYMENT_HOLD_SECONDS * 1000);
}

export async function offerPublished(
  client: PoolClient,
  bus: EventBus,
  event: EventRow,
  entry: { id: string; division_id: string },
): Promise<void> {
  await publishEntry(client, bus, 'events.entry_offered', event, entry);
}

/** When an invitation lapses: a partner code after 72 h, a club invitation when signup closes. Never later than that. */
export function inviteDeadline(event: Pick<EventRow, 'signup_closes_at'>, now = new Date()): Date {
  return new Date(Math.min(now.getTime() + INVITE_TTL_MS, event.signup_closes_at.getTime()));
}

/**
 * Cancels live entries, frees their units and detaches their players. The divisions must already be locked. A paid
 * place is marked for a full refund unless `refund` is false (a late cancel). A place that sits on an unpaid order
 * voids that order, except while commerce itself is releasing it.
 */
export async function cancelEntries(
  client: PoolClient,
  bus: EventBus,
  event: EventRow,
  entryIds: readonly string[],
  reason: string,
  options: { refund?: boolean; releasing?: boolean } = {},
): Promise<void> {
  if (entryIds.length === 0) return;
  const cancelled = await client.query<{ id: string; division_id: string; previous: EntryStatus }>(
    `WITH previous AS (
       SELECT id, status FROM mod_events.entry WHERE id = ANY($1::uuid[]) AND status <> 'cancelled' FOR UPDATE
     )
     UPDATE mod_events.entry AS e SET status = 'cancelled', cancel_reason = $2, expires_at = NULL, version = e.version + 1,
       refund_status = CASE WHEN $3 AND previous.status = 'confirmed' AND e.paid_at IS NOT NULL AND e.fee_fen > 0
                            THEN 'requested' ELSE e.refund_status END
     FROM previous WHERE e.id = previous.id
     RETURNING e.id, e.division_id, previous.status AS previous`,
    [entryIds, reason, options.refund ?? true],
  );
  if (cancelled.rows.length === 0) return;
  await client.query(`UPDATE mod_events.entry_player SET active = false WHERE entry_id = ANY($1::uuid[])`, [
    cancelled.rows.map((row) => row.id),
  ]);
  const freed = new Map<string, number>();
  for (const row of cancelled.rows) {
    if (OCCUPYING.includes(row.previous)) freed.set(row.division_id, (freed.get(row.division_id) ?? 0) + 1);
  }
  for (const [divisionId, units] of freed) {
    await client.query(`UPDATE mod_events.division SET taken_count = taken_count - $2 WHERE id = $1`, [divisionId, units]);
  }
  if (!options.releasing) {
    await client.query(
      `UPDATE mod_events.registration AS r SET void_order_id = e.order_id FROM mod_events.entry AS e
       WHERE r.id = e.registration_id AND e.id = ANY($1::uuid[]) AND e.order_id IS NOT NULL AND e.paid_at IS NULL`,
      [cancelled.rows.filter((row) => row.previous === 'pending_payment').map((row) => row.id)],
    );
  }
  for (const row of cancelled.rows) await publishEntry(client, bus, 'events.entry_cancelled', event, row);
}

/** Mixed games by person take at most half of the places from each sex. */
export async function sexCapReached(client: PoolClient, division: DivisionRow, member: MemberFacts): Promise<boolean> {
  if (division.gender_rule !== 'mixed' || division.entry_unit !== 'person') return false;
  const result = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM mod_events.entry AS e
       JOIN mod_events.entry_player AS p ON p.entry_id = e.id AND p.active
       JOIN core_profiles.members AS m ON m.id = p.member_id
     WHERE e.division_id = $1 AND e.status::text = ANY($2::text[]) AND m.sex::text = $3`,
    [division.id, OCCUPYING, member.sex],
  );
  return (result.rows[0]?.n ?? 0) >= Math.floor(division.capacity / 2);
}

/**
 * Fills free units from the waitlist in FIFO order. An entry that no longer passes the rules is cancelled; one that is
 * only blocked by the mixed sex cap keeps its place in the queue. A free place confirms directly and a paid one is
 * offered for payment, unless a partner has not accepted yet: then the unit is held for them as an invitation.
 */
export async function promote(client: PoolClient, bus: EventBus, event: EventRow, divisionIds: readonly string[]): Promise<void> {
  if (signupState(event, new Date()) !== 'open') return;
  for (const divisionId of [...new Set(divisionIds)].sort()) {
    const [division] = await lockDivisions(client, event.id, [divisionId]);
    if (!division || division.taken_count >= division.capacity) continue;
    const queue = await client.query<{ id: string; fee_fen: number; member_ids: (string | null)[]; pending: boolean }>(
      `SELECT e.id, e.fee_fen, array_agg(p.member_id ORDER BY p.position) AS member_ids, bool_or(p.consent = 'pending') AS pending
       FROM mod_events.entry AS e
         JOIN mod_events.entry_player AS p ON p.entry_id = e.id AND p.active
       WHERE e.division_id = $1 AND e.status = 'waitlisted'
       GROUP BY e.id
       ORDER BY e.queue_seq`,
      [divisionId],
    );
    const members = await loadMembers(
      client,
      queue.rows.flatMap((row) => row.member_ids.filter((id): id is string => id !== null)),
    );
    let taken = division.taken_count;
    for (const waiting of queue.rows) {
      if (taken >= division.capacity) break;
      const players = waiting.member_ids.filter((id): id is string => id !== null).map((id) => members.get(id));
      const refused = players.some((member) => !member || consentRefusal(member) || eligibilityRefusal(member, division));
      const [first] = players;
      if (refused || !first) {
        await cancelEntries(client, bus, event, [waiting.id], 'NOT_ELIGIBLE');
        continue;
      }
      if (await sexCapReached(client, division, first)) continue;
      const status: EntryStatus = waiting.pending ? 'invited' : waiting.fee_fen > 0 ? 'offered' : 'confirmed';
      const deadline = status === 'invited' ? inviteDeadline(event) : status === 'offered' ? offerDeadline(event) : null;
      await client.query(
        `UPDATE mod_events.entry SET status = $2::mod_events.entry_status, expires_at = $3, queue_seq = NULL, version = version + 1
         WHERE id = $1`,
        [waiting.id, status, deadline],
      );
      await client.query(`UPDATE mod_events.division SET taken_count = taken_count + 1 WHERE id = $1`, [divisionId]);
      taken += 1;
      const entry = { id: waiting.id, division_id: divisionId };
      if (status === 'invited') await invitationPublished(client, bus, event, entry);
      else if (status === 'offered') await offerPublished(client, bus, event, entry);
      else await confirmationPublished(client, bus, event, entry);
    }
  }
}

const ORPHAN = ` OR NOT EXISTS (SELECT 1 FROM core_commerce."order" AS o WHERE o.id = order_id)`;

/**
 * Lapses invitations, offers and unordered holds that are past their deadline. Once signup has closed the waitlist and
 * every open invitation and offer go too. A held place that is on an order is left to commerce. The caller holds the
 * event row (FOR UPDATE, or SHARE with the divisions locked here). Safe to repeat.
 */
export async function expireEntries(
  client: PoolClient,
  bus: EventBus,
  event: EventRow,
  now: Date,
  // A place held for an order that was never written. Only the service connection may look orders up.
  options: { orphans?: boolean } = {},
): Promise<void> {
  const closed = event.signup_closes_at <= now;
  await lockDivisions(client, event.id);
  const due = await client.query<{ id: string; division_id: string; status: EntryStatus }>(
    `SELECT id, division_id, status FROM mod_events.entry
     WHERE event_id = $1
       AND (($2 AND status IN ('waitlisted', 'invited', 'offered'))
         OR (status IN ('invited', 'offered') AND expires_at <= $3)
         OR (status = 'pending_payment' AND expires_at <= $3 AND (order_id IS NULL${options.orphans ? ORPHAN : ''})))
     ORDER BY id`,
    [event.id, closed, now],
  );
  const reasonFor = (status: EntryStatus) =>
    status === 'pending_payment' ? 'payment_timeout' : closed ? 'SIGNUP_CLOSED' : status === 'offered' ? 'OFFER_EXPIRED' : 'INVITE_EXPIRED';
  for (const reason of new Set(due.rows.map((row) => reasonFor(row.status)))) {
    const ids = due.rows.filter((row) => reasonFor(row.status) === reason).map((row) => row.id);
    await cancelEntries(client, bus, event, ids, reason);
  }
  if (!closed) await promote(client, bus, event, due.rows.map((row) => row.division_id));
}

/** Cancels the event and every live entry. The caller holds the event row FOR UPDATE. Safe to repeat. */
export async function cancelEvent(client: PoolClient, bus: EventBus, event: EventRow, reason: string): Promise<EventRow> {
  if (event.status === 'cancelled') return event;
  await lockDivisions(client, event.id);
  const updated = await client.query<EventRow>(
    `UPDATE mod_events.event SET status = 'cancelled', cancel_reason = $2, version = version + 1
     WHERE id = $1 RETURNING ${EVENT_COLUMNS}`,
    [event.id, reason],
  );
  const live = await client.query<{ id: string }>(
    `SELECT id FROM mod_events.entry WHERE event_id = $1 AND status <> 'cancelled' ORDER BY id`,
    [event.id],
  );
  await cancelEntries(
    client,
    bus,
    event,
    live.rows.map((row) => row.id),
    'event_cancelled',
  );
  if (event.status === 'published') {
    await bus.publish(
      'events.event_cancelled',
      { eventId: event.id, tenantId: event.tenant_id, occurredAt: new Date().toISOString() },
      client,
    );
  }
  return updated.rows[0] ?? event;
}
