import type { Pool } from 'pg';
import { z } from 'zod';
import type { ReviewTarget, ReviewTargetProvider } from '../../core/kernel/extension-points';

const UUID = z.uuid();

/**
 * Coach and venue providers live here. Coaching source must not name this
 * extension, and tenancy must not query court-booking tables. gear_product
 * stays registered by the gear catalog.
 */
export function coachReviewTarget(pool: Pool): ReviewTargetProvider {
  return {
    targetType: 'coach',
    resolve: (id) => resolveCoach(pool, id),
    canVerifyPurchase: (userId, targetId, orderId) => coachOrderOwned(pool, userId, targetId, orderId),
    canVerifyBooking: (userId, targetId, bookingId) => coachBookingOwned(pool, userId, targetId, bookingId),
  };
}

export function venueReviewTarget(pool: Pool): ReviewTargetProvider {
  return {
    targetType: 'venue_location',
    resolve: (id) => resolveVenue(pool, id),
    canVerifyPurchase: (userId, targetId, orderId) => venueOrderOwned(pool, userId, targetId, orderId),
    canVerifyBooking: (userId, targetId, bookingId) => venueBookingOwned(pool, userId, targetId, bookingId),
  };
}

async function resolveCoach(pool: Pool, id: string): Promise<ReviewTarget | null> {
  if (!UUID.safeParse(id).success) return null;
  if (!(await hasRelation(pool, 'mod_coaching.coach_profile'))) return null;
  const rows = await pool.query<{ id: string; sport_id: string; display_name: string | null }>(
    `SELECT p.id, p.sport_id, u.display_name
     FROM mod_coaching.coach_profile p
     JOIN core_tenancy.staff_membership m ON m.id = p.staff_membership_id
     JOIN core_identity.users u ON u.id = m.user_id
     WHERE p.id = $1 AND p.status = 'active'`,
    [id],
  );
  const row = rows.rows[0];
  if (!row) return null;
  return {
    type: 'coach',
    id: row.id,
    title: row.display_name?.trim() || '教练',
    sportId: row.sport_id,
  };
}

async function resolveVenue(pool: Pool, id: string): Promise<ReviewTarget | null> {
  if (!UUID.safeParse(id).success) return null;
  const rows = await pool.query<{ id: string; name: string }>(
    `SELECT id, name FROM core_tenancy.location WHERE id = $1`,
    [id],
  );
  const row = rows.rows[0];
  if (!row) return null;
  return { type: 'venue_location', id: row.id, title: row.name };
}

async function coachBookingOwned(pool: Pool, userId: string, targetId: string, bookingId: string): Promise<boolean> {
  if (!ids(userId, targetId, bookingId)) return false;
  if (!(await hasRelation(pool, 'mod_coaching.lesson_booking'))) return false;
  const rows = await pool.query(
    `SELECT 1 FROM mod_coaching.lesson_booking
     WHERE id = $1 AND buyer_user_id = $2 AND coach_profile_id = $3 AND status <> 'cancelled'
     LIMIT 1`,
    [bookingId, userId, targetId],
  );
  return (rows.rowCount ?? 0) > 0;
}

async function coachOrderOwned(pool: Pool, userId: string, targetId: string, orderId: string): Promise<boolean> {
  if (!ids(userId, targetId, orderId)) return false;
  if (!(await hasRelation(pool, 'mod_coaching.lesson_booking'))) return false;
  const rows = await pool.query(
    `SELECT 1 FROM mod_coaching.lesson_booking
     WHERE order_id = $1 AND buyer_user_id = $2 AND coach_profile_id = $3 AND status <> 'cancelled'
     LIMIT 1`,
    [orderId, userId, targetId],
  );
  return (rows.rowCount ?? 0) > 0;
}

async function venueBookingOwned(pool: Pool, userId: string, targetId: string, bookingId: string): Promise<boolean> {
  if (!ids(userId, targetId, bookingId)) return false;
  if (!(await hasRelation(pool, 'mod_court_booking.court_booking'))) return false;
  const rows = await pool.query(
    `SELECT 1 FROM mod_court_booking.court_booking
     WHERE id = $1 AND buyer_user_id = $2 AND location_id = $3
       AND status IN ('confirmed', 'checked_in')
     LIMIT 1`,
    [bookingId, userId, targetId],
  );
  return (rows.rowCount ?? 0) > 0;
}

async function venueOrderOwned(pool: Pool, userId: string, targetId: string, orderId: string): Promise<boolean> {
  if (!ids(userId, targetId, orderId)) return false;
  if (!(await hasRelation(pool, 'mod_court_booking.court_booking'))) return false;
  const rows = await pool.query(
    `SELECT 1 FROM mod_court_booking.court_booking
     WHERE order_id = $1 AND buyer_user_id = $2 AND location_id = $3
       AND status IN ('confirmed', 'checked_in')
     LIMIT 1`,
    [orderId, userId, targetId],
  );
  return (rows.rowCount ?? 0) > 0;
}

function ids(...values: string[]): boolean {
  return values.every((value) => UUID.safeParse(value).success);
}

async function hasRelation(pool: Pool, name: string): Promise<boolean> {
  const rows = await pool.query<{ name: string | null }>(`SELECT to_regclass($1) AS name`, [name]);
  return Boolean(rows.rows[0]?.name);
}
