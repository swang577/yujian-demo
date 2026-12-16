import type { Pool } from 'pg';
import type { BookingNoticeSource, BookingNoticeSubject } from '../../core/kernel/extension-points';

const SQL = `SELECT e.id, e.tenant_id, e.guardian_user_id, e.member_id, e.status::text AS status, e.term_enrollment_id,
    s.status::text AS session_status, s.starts_at, l.name AS location_name, t.name AS item_name,
    (SELECT min(s2.starts_at) FROM mod_classes.enrollment AS e2
       JOIN mod_classes.class_session AS s2 ON s2.id = e2.session_id
      WHERE e2.term_enrollment_id = e.term_enrollment_id AND e2.status = 'enrolled') AS term_starts_at
  FROM mod_classes.enrollment AS e
  JOIN mod_classes.class_session AS s ON s.id = e.session_id
  JOIN mod_classes.class_template AS t ON t.id = s.template_id
  JOIN core_tenancy.location AS l ON l.id = t.location_id`;

interface Row {
  id: string;
  tenant_id: string;
  guardian_user_id: string | null;
  member_id: string;
  status: string;
  term_enrollment_id: string | null;
  session_status: string;
  starts_at: Date;
  location_name: string;
  item_name: string;
  term_starts_at: Date | null;
}

function subject(row: Row): BookingNoticeSubject {
  return {
    refType: 'class_enrollment',
    refId: row.id,
    tenantId: row.tenant_id,
    userId: row.guardian_user_id,
    memberId: row.member_id,
    locationName: row.location_name,
    itemName: row.item_name,
    startAt: row.starts_at,
    active: row.status === 'enrolled' && row.session_status === 'scheduled',
    selfService: true,
    groupId: row.term_enrollment_id,
    ...(row.term_starts_at ? { groupStartAt: row.term_starts_at } : {}),
  };
}

export function classNoticeSource(pool: Pool): BookingNoticeSource {
  return {
    refType: 'class_enrollment',
    find: async (db, refId) => {
      const rows = await db.query<Row>(`${SQL} WHERE e.id = $1`, [refId]);
      return rows.rows[0] ? subject(rows.rows[0]) : null;
    },
    upcoming: async (from, to) => {
      const rows = await pool.query<Row>(
        `${SQL} WHERE e.status = 'enrolled' AND s.status = 'scheduled' AND s.starts_at > $1 AND s.starts_at <= $2`,
        [from, to],
      );
      return rows.rows.map(subject);
    },
  };
}
