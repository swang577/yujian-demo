import type { Pool } from 'pg';
import type { BookingNoticeSource, BookingNoticeSubject } from '../../core/kernel/extension-points';

// The label, not the coach's name: an SMS is readable on a locked screen.
const SQL = `SELECT b.id, b.tenant_id, b.buyer_user_id, b.member_id, b.status::text AS status, b.channel, b.lesson_type::text AS lesson_type,
    COALESCE(b.start_at, (SELECT min(s.start_at) FROM mod_scheduling.slot AS s WHERE s.id = ANY(b.slot_ids))) AS start_at,
    COALESCE(
      (SELECT l.name FROM mod_scheduling.slot AS s
         JOIN mod_scheduling.resource AS r ON r.id = s.resource_id
         JOIN core_tenancy.location AS l ON l.id = r.location_id
        WHERE s.id = ANY(b.slot_ids) LIMIT 1),
      m.display_name) AS location_name
  FROM mod_coaching.lesson_booking AS b
  JOIN core_tenancy.merchant AS m ON m.id = b.tenant_id`;

interface Row {
  id: string;
  tenant_id: string;
  buyer_user_id: string | null;
  member_id: string | null;
  status: string;
  channel: string;
  lesson_type: string;
  start_at: Date;
  location_name: string;
}

function subject(row: Row): BookingNoticeSubject {
  return {
    refType: 'lesson_booking',
    refId: row.id,
    tenantId: row.tenant_id,
    userId: row.buyer_user_id,
    memberId: row.member_id,
    locationName: row.location_name,
    itemName: row.lesson_type === 'trial' ? '体验课' : '私教课',
    startAt: row.start_at,
    active: row.status === 'confirmed',
    selfService: row.channel === 'app',
    groupId: null,
  };
}

export function lessonNoticeSource(pool: Pool): BookingNoticeSource {
  return {
    refType: 'lesson_booking',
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
