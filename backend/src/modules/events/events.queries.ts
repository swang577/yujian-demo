import type { Pool } from 'pg';
import { ageYears } from '../../core/profiles/age';
import { ADULT_AGE, maskName, refundable, type EntryStatus, type EventStatus } from './events.policy';

/** Venue and club names by venue id, also for hosts that are no longer publicly listed. */
export async function placesOf(pool: Pool, venueIds: readonly string[]) {
  const rows = await pool.query<{
    id: string;
    name: string;
    address_line: string;
    city_code: string;
    district_code: string;
    tenant_id: string;
    club_name: string;
  }>(
    `SELECT v.id, v.name, v.address_line, v.city_code, v.district_code, v.tenant_id, coalesce(p.display_name, '') AS club_name
     FROM mod_clubs.venue AS v LEFT JOIN mod_clubs.club_profile AS p ON p.tenant_id = v.tenant_id
     WHERE v.id = ANY($1::uuid[])`,
    [venueIds],
  );
  return new Map(
    rows.rows.map((row) => [
      row.id,
      {
        club: { tenantId: row.tenant_id, name: row.club_name },
        venue: {
          id: row.id,
          name: row.name,
          addressLine: row.address_line,
          cityCode: row.city_code,
          districtCode: row.district_code,
        },
      },
    ]),
  );
}

export async function waitlistCounts(pool: Pool, eventId: string): Promise<Map<string, number>> {
  const rows = await pool.query<{ division_id: string; n: number }>(
    `SELECT division_id, count(*)::int AS n FROM mod_events.entry WHERE event_id = $1 AND status = 'waitlisted' GROUP BY division_id`,
    [eventId],
  );
  return new Map(rows.rows.map((row) => [row.division_id, row.n]));
}

interface MyPlayer {
  position: number;
  consent: 'accepted' | 'pending';
  memberId: string | null;
  userId: string | null;
  accountId: string | null;
  guardianId: string | null;
  name: string | null;
  dateOfBirth: string | null;
}

interface MyEntryRow {
  entry_id: string;
  registration_id: string;
  owner_user_id: string;
  source: string;
  status: EntryStatus;
  cancel_reason: string | null;
  expires_at: Date | null;
  fee_fen: number;
  order_id: string | null;
  refund_status: 'none' | 'requested' | 'done';
  paid: boolean;
  refund_cutoff_hours: number;
  schedule_changed_at: Date | null;
  signed_up_at: Date;
  players: MyPlayer[];
  division_id: string;
  division_name: string;
  queue_position: number | null;
  event_id: string;
  title: string;
  kind: string;
  sport_id: string;
  starts_at: Date;
  ends_at: Date;
  event_status: EventStatus;
  hidden: boolean;
  venue_id: string;
}

/**
 * The only cross-club read of a player's signups. It runs on the service connection, so the filter (registrant, player,
 * or primary guardian of a player) is the whole access rule: never remove it.
 */
export async function myEntries(pool: Pool, userId: string, filter: { state?: 'upcoming' | 'past'; eventId?: string }) {
  const rows = await pool.query<MyEntryRow>(
    `SELECT e.id AS entry_id, e.registration_id, r.owner_user_id, r.source, e.status, e.cancel_reason, e.expires_at,
            e.division_id, d.name AS division_name, e.fee_fen, e.order_id, e.refund_status, e.paid_at IS NOT NULL AS paid,
            ev.refund_cutoff_hours, ev.schedule_changed_at, e.created_at AS signed_up_at,
            (SELECT json_agg(json_build_object(
                'position', p.position, 'consent', p.consent, 'memberId', p.member_id, 'userId', p.user_id,
                'accountId', m.account_id, 'guardianId', h.primary_guardian_account_id, 'name', m.display_name,
                'dateOfBirth', to_char(m.date_of_birth, 'YYYY-MM-DD')) ORDER BY p.position)
             FROM mod_events.entry_player AS p
               LEFT JOIN core_profiles.members AS m ON m.id = p.member_id
               LEFT JOIN core_profiles.households AS h ON h.id = m.household_id
             WHERE p.entry_id = e.id) AS players,
            CASE WHEN e.status = 'waitlisted' THEN (
              SELECT count(*)::int FROM mod_events.entry AS q
              WHERE q.division_id = e.division_id AND q.status = 'waitlisted' AND q.queue_seq <= e.queue_seq
            ) END AS queue_position,
            ev.id AS event_id, ev.title, ev.kind, ev.sport_id, ev.starts_at, ev.ends_at, ev.status AS event_status, ev.hidden,
            ev.venue_id
     FROM mod_events.entry AS e
     JOIN mod_events.registration AS r ON r.id = e.registration_id
     JOIN mod_events.division AS d ON d.id = e.division_id
     JOIN mod_events.event AS ev ON ev.id = e.event_id
     WHERE (r.owner_user_id = $1 OR EXISTS (
              SELECT 1 FROM mod_events.entry_player AS p
                LEFT JOIN core_profiles.members AS m ON m.id = p.member_id
                LEFT JOIN core_profiles.households AS h ON h.id = m.household_id
              WHERE p.entry_id = e.id AND (p.user_id = $1 OR h.primary_guardian_account_id = $1)))
       AND ($2::uuid IS NULL OR ev.id = $2::uuid)
       AND ($3::text IS NULL OR ($3 = 'upcoming') = (ev.ends_at >= now()))
     ORDER BY CASE WHEN $3 = 'past' THEN ev.starts_at END DESC, ev.starts_at, e.created_at DESC, e.id
     LIMIT 200`,
    [userId, filter.eventId ?? null, filter.state ?? null],
  );
  const places = await placesOf(
    pool,
    rows.rows.map((row) => row.venue_id),
  );
  const now = new Date();
  return rows.rows.map((row) => {
    const isMine = (player: MyPlayer) => player.userId === userId || player.accountId === userId || player.guardianId === userId;
    // Only an adult for their own account, or the guardian, may answer or give up a place.
    const mayAct = (player: MyPlayer) =>
      player.accountId === userId
        ? player.dateOfBirth !== null && ageYears(player.dateOfBirth) >= ADULT_AGE
        : player.guardianId === userId;
    const shown = row.players.find(isMine) ?? row.players[0];
    const live = row.status !== 'cancelled' && row.event_status === 'published' && now < row.starts_at;
    const canAccept =
      live &&
      (row.status === 'invited' || row.status === 'waitlisted') &&
      row.players.some((player) => player.consent === 'pending' && mayAct(player));
    const owed = row.status === 'confirmed' && row.paid && refundable(row, row.signed_up_at, now);
    // Without a refund to give back, only the payer may give a paid place up.
    const forfeits = row.status === 'confirmed' && row.paid && row.fee_fen > 0 && !owed;
    return {
      entryId: row.entry_id,
      registrationId: row.registration_id,
      source: row.source,
      status: row.status,
      cancelReason: row.cancel_reason,
      memberId: shown && isMine(shown) ? shown.memberId : (row.players[0]?.memberId ?? null),
      // Another family's member id never leaves the server, and their name is masked.
      players: row.players.map((player) => ({
        position: player.position,
        consent: player.consent,
        mine: isMine(player),
        memberId: isMine(player) ? player.memberId : null,
        name: player.name === null ? null : isMine(player) ? player.name : maskName(player.name),
      })),
      divisionId: row.division_id,
      divisionName: row.division_name,
      queuePosition: row.queue_position,
      expiresAt: row.expires_at?.toISOString() ?? null,
      feeFen: row.fee_fen,
      refundStatus: row.refund_status,
      // Only the registrant pays: an offered place, or a held one that has no order yet or an unfinished one.
      paymentDue: live && row.owner_user_id === userId && row.fee_fen > 0 && (row.status === 'offered' || row.status === 'pending_payment'),
      orderId: row.owner_user_id === userId ? row.order_id : null,
      // What cancelling now would return.
      refundOnCancel: owed ? row.fee_fen : 0,
      canAccept,
      canCancel: live && (row.owner_user_id === userId || (!forfeits && row.players.some(mayAct))),
      event: {
        id: row.event_id,
        title: row.title,
        kind: row.kind,
        sportId: row.sport_id,
        startsAt: row.starts_at.toISOString(),
        endsAt: row.ends_at.toISOString(),
        status: row.event_status,
        hidden: row.hidden,
        ...places.get(row.venue_id),
      },
    };
  });
}

export async function myHostedGames(pool: Pool, userId: string, state: 'upcoming' | 'past') {
  const rows = await pool.query<{
    id: string;
    title: string;
    sport_id: string;
    starts_at: Date;
    ends_at: Date;
    status: EventStatus;
    hidden: boolean;
    venue_id: string;
    capacity: number;
    taken: number;
  }>(
    `SELECT e.id, e.title, e.sport_id, e.starts_at, e.ends_at, e.status, e.hidden, e.venue_id,
            sum(d.capacity)::int AS capacity, sum(d.taken_count)::int AS taken
     FROM mod_events.event AS e JOIN mod_events.division AS d ON d.event_id = e.id
     WHERE e.creator_user_id = $1 AND e.creator_type = 'player' AND ($2 = 'upcoming') = (e.ends_at >= now())
     GROUP BY e.id
     ORDER BY e.starts_at, e.id
     LIMIT 100`,
    [userId, state],
  );
  const places = await placesOf(
    pool,
    rows.rows.map((row) => row.venue_id),
  );
  return rows.rows.map((row) => ({
    id: row.id,
    title: row.title,
    sportId: row.sport_id,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    status: row.status,
    hidden: row.hidden,
    capacity: row.capacity,
    takenCount: row.taken,
    ...places.get(row.venue_id),
  }));
}
