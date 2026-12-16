import type { Pool } from 'pg';
import type { BookingNoticeSource, BookingNoticeSubject } from '../../core/kernel/extension-points';

const SQL = `SELECT b.id, b.tenant_id, b.buyer_user_id, b.status::text AS status, b.channel,
    COALESCE(b.start_at, (b.pricing_snapshot->'lines'->0->>'startAt')::timestamptz) AS start_at,
    l.name AS location_name, r.name AS item_name
  FROM mod_court_booking.court_booking AS b
  JOIN core_tenancy.location AS l ON l.id = b.location_id
  JOIN mod_scheduling.resource AS r ON r.id = b.resource_id`;

interface Row {
  id: string;
  tenant_id: string;
  buyer_user_id: string | null;
  status: string;
  channel: string;
  start_at: Date;
  location_name: string;
  item_name: string;
}

function subject(row: Row): BookingNoticeSubject {
  return {
    refType: 'court_booking',
    refId: row.id,
    tenantId: row.tenant_id,
    userId: row.buyer_user_id,
    memberId: null,
    locationName: row.location_name,
    itemName: row.item_name,
    startAt: row.start_at,
    active: row.status === 'confirmed',
    selfService: row.channel === 'app',
    groupId: null,
  };
}

export function courtNoticeSource(pool: Pool): BookingNoticeSource {
  return {
    refType: 'court_booking',
    find: async (db, refId) => {
      const rows = await db.query<Row>(`${SQL} WHERE b.id = $1`, [refId]);
      return rows.rows[0] ? subject(rows.rows[0]) : null;
    },
    upcoming: async (from, to) => {
      const rows = await pool.query<Row>(`${SQL} WHERE b.status = 'confirmed' AND b.start_at > $1 AND b.start_at <= $2`, [from, to]);
      return rows.rows.map(subject);
    },
  };
}
