import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { maskPhone } from '../../core/identity/phone';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { toCsv, toXlsx, type CellValue } from '../../core/kernel/files/spreadsheet';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { FIELD_ENCRYPTION } from '../../ports/tokens';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import { dateRange } from './venue-records.policy';
import { presentTables } from './venue-records.sql';

const PAGE = 100;
const HOUR_MS = 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PhoneColumns {
  phone_ciphertext: Buffer | null;
  phone_key_id: string | null;
  phone_iv: Buffer | null;
}

interface BookingExportRow extends PhoneColumns {
  kind: string;
  start_at: Date;
  end_at: Date;
  location: string | null;
  resource: string | null;
  customer: string | null;
  guest_last4: string | null;
  channel: string | null;
  pay_method: string | null;
  total_fen: number | null;
  status: string;
  created_at: Date;
}

interface Export {
  filename: string;
  contentType: string;
  body: Buffer;
}

@Injectable()
export class VenueRecordsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
  ) {}

  async students(actor: TenantContext, q: string | undefined, offsetText: string | undefined): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const offset = offsetText ? Number(offsetText) : 0;
    if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) throw new ApiException(400, 'VALIDATION_FAILED');
    const scope = await this.studentIds(actor);
    const rows = await this.pool.query<
      PhoneColumns & { id: string; name: string; who: string; status: string; guardian_name: string | null }
    >(
      `SELECT m.id, m.display_name AS name, m.who::text AS who, m.status::text AS status, u.display_name AS guardian_name,
              u.phone_ciphertext, u.phone_key_id, u.phone_iv
       FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
       JOIN core_identity.users AS u ON u.id = h.primary_guardian_account_id AND u.anonymized_at IS NULL
       WHERE m.id IN (${scope.sql}) AND m.status <> 'archived'
         AND ($${scope.values.length + 1}::text IS NULL OR position(lower($${scope.values.length + 1}) IN lower(m.display_name)) > 0)
       ORDER BY m.display_name, m.id
       LIMIT ${PAGE + 1} OFFSET $${scope.values.length + 2}`,
      [...scope.values, q?.trim() || null, offset],
    );
    return {
      students: rows.rows.slice(0, PAGE).map((row) => ({
        memberId: row.id,
        name: row.name,
        who: row.who,
        status: row.status,
        guardianName: row.guardian_name,
        guardianPhoneMasked: this.masked(row),
      })),
      nextOffset: rows.rows.length > PAGE ? offset + PAGE : null,
    };
  }

  async revealContact(actor: TenantContext, memberId: string, reason: string): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    if (!UUID_RE.test(memberId)) throw new ApiException(404, 'MEMBER_NOT_FOUND');
    await this.limits.hit(`venue-records:reveal:${actor.membershipId}`, 30, HOUR_MS, 'RATE_LIMITED');
    const scope = await this.studentIds(actor);
    const rows = await this.pool.query<PhoneColumns & { guardian_name: string | null }>(
      `SELECT u.display_name AS guardian_name, u.phone_ciphertext, u.phone_key_id, u.phone_iv
       FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
       JOIN core_identity.users AS u ON u.id = h.primary_guardian_account_id AND u.anonymized_at IS NULL
       WHERE m.id = $${scope.values.length + 1} AND m.status <> 'archived' AND m.id IN (${scope.sql})`,
      [...scope.values, memberId],
    );
    const row = rows.rows[0];
    // The same answer for "no such member" and "not your student".
    if (!row) throw new ApiException(404, 'MEMBER_NOT_FOUND');
    const phone = this.phone(row);
    await this.audit.append({
      actorType: 'staff',
      actorId: actor.userId,
      action: 'venue.contact_revealed',
      targetType: 'member',
      targetId: memberId,
      metadata: { tenantId: actor.tenantId, membershipId: actor.membershipId, reason },
    });
    return { memberId, guardianName: row.guardian_name, guardianPhone: phone };
  }

  /** Members this staff member may see: the venue's students, or for a coach only the ones they teach. */
  private async studentIds(actor: TenantContext): Promise<{ sql: string; values: unknown[] }> {
    const has = await presentTables(this.pool);
    const coach = actor.role === 'coach';
    const values: unknown[] = coach ? [actor.tenantId, actor.membershipId] : [actor.tenantId];
    const parts: string[] = [coach ? 'SELECT NULL::uuid WHERE $1::uuid IS NULL AND $2::uuid IS NULL' : 'SELECT NULL::uuid WHERE $1::uuid IS NULL'];
    if (has('mod_coaching.lesson_booking')) {
      parts.push(
        `SELECT b.member_id FROM mod_coaching.lesson_booking AS b
         ${coach ? 'JOIN mod_coaching.coach_profile AS c ON c.id = b.coach_profile_id AND c.staff_membership_id = $2' : ''}
         WHERE b.tenant_id = $1 AND b.status <> 'cancelled' AND b.member_id IS NOT NULL`,
      );
    }
    if (has('mod_classes.enrollment')) {
      parts.push(
        `SELECT e.member_id FROM mod_classes.enrollment AS e
         ${
           coach
             ? `JOIN mod_classes.class_session AS s ON s.id = e.session_id
                JOIN mod_classes.class_template AS t ON t.id = s.template_id
                JOIN mod_coaching.coach_profile AS c ON c.id = t.coach_profile_id AND c.staff_membership_id = $2`
             : ''
         }
         WHERE e.tenant_id = $1 AND e.status = 'enrolled'`,
      );
    }
    if (!coach && has('mod_packages.package_ledger')) {
      parts.push('SELECT member_id FROM mod_packages.member_package WHERE tenant_id = $1');
    }
    return { sql: parts.join(' UNION '), values };
  }

  async export(
    actor: TenantContext,
    kind: string,
    fromText: string | undefined,
    toText: string | undefined,
    format = 'csv',
  ): Promise<Export> {
    await this.tenancy.assertOperational(actor.tenantId);
    if ((kind !== 'bookings' && kind !== 'lesson-deductions') || (format !== 'csv' && format !== 'xlsx')) {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    const range = dateRange(fromText, toText);
    await this.limits.hit(`venue-records:export:${actor.tenantId}`, 30, HOUR_MS, 'RATE_LIMITED');
    const rows =
      kind === 'bookings' ? await this.bookingRows(actor.tenantId, range) : await this.deductionRows(actor.tenantId, range);
    await this.audit.append({
      actorType: 'staff',
      actorId: actor.userId,
      action: 'venue.records_exported',
      targetType: 'merchant',
      targetId: actor.tenantId,
      metadata: { tenantId: actor.tenantId, kind, format, from: range.from, to: range.to, rows: rows.length - 1 },
    });
    const filename = `${kind}-${range.from}-${range.to}.${format}`;
    return format === 'csv'
      ? { filename, contentType: 'text/csv; charset=utf-8', body: Buffer.from(toCsv(rows), 'utf8') }
      : {
          filename,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          body: toXlsx([{ name: kind === 'bookings' ? '预约' : '课时扣减', rows }]),
        };
  }

  private async bookingRows(tenantId: string, range: { from: string; to: string }): Promise<CellValue[][]> {
    const has = await presentTables(this.pool);
    const desk = has('mod_front_desk.front_desk_order_link');
    const guestName = desk ? 'g.display_name' : 'NULL::text';
    const guestLast4 = desk ? 'g.phone_last4::text' : 'NULL::text';
    const guestJoin = desk
      ? `LEFT JOIN mod_front_desk.front_desk_order_link AS link ON link.order_id = b.order_id
         LEFT JOIN mod_front_desk.guest_customer AS g ON g.id = link.guest_customer_id`
      : '';
    const onDay = (column: string) => `(${column} AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $2::date AND $3::date`;
    const parts: string[] = [];
    if (has('mod_court_booking.court_booking')) {
      parts.push(
        `SELECT '场地' AS kind, b.start_at, b.end_at, loc.name AS location, r.name AS resource,
                COALESCE(u.display_name, ${guestName}) AS customer, ${guestLast4} AS guest_last4, b.channel, b.pay_method,
                b.total_fen, b.status::text AS status, b.created_at, u.phone_ciphertext, u.phone_key_id, u.phone_iv, b.id
         FROM mod_court_booking.court_booking AS b
         LEFT JOIN core_tenancy.location AS loc ON loc.id = b.location_id
         LEFT JOIN mod_scheduling.resource AS r ON r.id = b.resource_id
         LEFT JOIN core_identity.users AS u ON u.id = b.buyer_user_id
         ${guestJoin}
         WHERE b.tenant_id = $1 AND b.status <> 'draft' AND ${onDay('b.start_at')}`,
      );
    }
    if (has('mod_coaching.lesson_booking')) {
      parts.push(
        `SELECT CASE b.lesson_type::text WHEN 'trial' THEN '试课' ELSE '私教' END, b.start_at, b.end_at, loc.name, coach_user.display_name,
                COALESCE(m.display_name, u.display_name, ${guestName}), ${guestLast4}, b.channel, b.pay_method,
                b.total_fen, b.status::text, b.created_at, u.phone_ciphertext, u.phone_key_id, u.phone_iv, b.id
         FROM mod_coaching.lesson_booking AS b
         LEFT JOIN core_tenancy.location AS loc ON loc.id = b.location_id
         LEFT JOIN mod_coaching.coach_profile AS c ON c.id = b.coach_profile_id
         LEFT JOIN core_tenancy.staff_membership AS sm ON sm.id = c.staff_membership_id
         LEFT JOIN core_identity.users AS coach_user ON coach_user.id = sm.user_id
         LEFT JOIN core_profiles.members AS m ON m.id = b.member_id
         LEFT JOIN core_identity.users AS u ON u.id = b.buyer_user_id
         ${guestJoin}
         WHERE b.tenant_id = $1 AND ${onDay('b.start_at')}`,
      );
    }
    if (has('mod_classes.enrollment')) {
      parts.push(
        `SELECT '团课', s.starts_at, s.ends_at, loc.name, t.name, m.display_name, NULL::text, NULL::text, NULL::text, NULL::int,
                CASE WHEN a.id IS NOT NULL THEN 'checked_in' ELSE e.status::text END, e.created_at,
                u.phone_ciphertext, u.phone_key_id, u.phone_iv, e.id
         FROM mod_classes.enrollment AS e
         JOIN mod_classes.class_session AS s ON s.id = e.session_id
         JOIN mod_classes.class_template AS t ON t.id = s.template_id
         LEFT JOIN mod_classes.attendance AS a ON a.session_id = e.session_id AND a.member_id = e.member_id
         LEFT JOIN core_tenancy.location AS loc ON loc.id = t.location_id
         LEFT JOIN core_profiles.members AS m ON m.id = e.member_id
         LEFT JOIN core_profiles.households AS h ON h.id = m.household_id
         LEFT JOIN core_identity.users AS u ON u.id = h.primary_guardian_account_id
         WHERE e.tenant_id = $1 AND ${onDay('s.starts_at')}`,
      );
    }
    const found = parts.length
      ? await this.pool.query<BookingExportRow>(`${parts.join(' UNION ALL ')} ORDER BY 2, 16`, [tenantId, range.from, range.to])
      : { rows: [] };
    return [
      ['日期', '开始', '结束', '类型', '场馆', '场地/教练/课程', '客户', '手机', '渠道', '支付方式', '金额(元)', '状态', '下单时间'],
      ...found.rows.map((row) => {
        const start = shanghai(row.start_at);
        return [
          start.slice(0, 10),
          start.slice(11),
          shanghai(row.end_at).slice(11),
          row.kind,
          row.location,
          row.resource,
          row.customer,
          this.masked(row) ?? (row.guest_last4 ? `****${row.guest_last4}` : null),
          row.channel === 'app' ? 'App' : row.channel === 'desk' ? '前台' : null,
          row.pay_method,
          row.total_fen === null ? null : row.total_fen / 100,
          row.status,
          shanghai(row.created_at),
        ];
      }),
    ];
  }

  private async deductionRows(tenantId: string, range: { from: string; to: string }): Promise<CellValue[][]> {
    const has = await presentTables(this.pool);
    const found = has('mod_packages.package_ledger')
      ? await this.pool.query<{
          created_at: Date;
          member: string | null;
          product: string;
          entry_type: string;
          session_delta: number;
          ref_type: string | null;
          ref_id: string | null;
          reason: string | null;
          staff: string | null;
        }>(
          `SELECT l.created_at, m.display_name AS member, p.name AS product, l.entry_type::text AS entry_type, l.session_delta,
                  l.ref_check_in_type AS ref_type, l.ref_check_in_id::text AS ref_id, l.reason_text AS reason, su.display_name AS staff
           FROM mod_packages.package_ledger AS l
           JOIN mod_packages.member_package AS mp ON mp.id = l.member_package_id
           JOIN mod_packages.package_product AS p ON p.id = mp.product_id
           LEFT JOIN core_profiles.members AS m ON m.id = mp.member_id
           LEFT JOIN core_tenancy.staff_membership AS sm ON sm.id = l.actor_membership_id
           LEFT JOIN core_identity.users AS su ON su.id = sm.user_id
           WHERE l.tenant_id = $1 AND l.entry_type::text <> 'credit' AND l.reason_code IS DISTINCT FROM 'opening_import'
             AND (l.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $2::date AND $3::date
           ORDER BY l.created_at, l.id`,
          [tenantId, range.from, range.to],
        )
      : { rows: [] };
    const labels: Record<string, string> = { debit: '扣课', reversal: '退回', adjustment: '人工调整', expiry: '过期' };
    return [
      ['时间', '学员', '课包', '类型', '课时变动', '关联类型', '关联编号', '原因', '操作员工'],
      ...found.rows.map((row) => [
        shanghai(row.created_at),
        row.member,
        row.product,
        labels[row.entry_type] ?? row.entry_type,
        row.session_delta,
        row.ref_type,
        row.ref_id,
        row.reason,
        row.staff,
      ]),
    ];
  }

  private phone(row: PhoneColumns): string | null {
    if (!row.phone_ciphertext || !row.phone_key_id || !row.phone_iv) return null;
    return this.encryption.decrypt({ ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv }, 'phone');
  }

  private masked(row: PhoneColumns): string | null {
    const phone = this.phone(row);
    return phone ? maskPhone(phone) : null;
  }
}

/** `YYYY-MM-DD HH:mm` in Shanghai. */
function shanghai(at: Date): string {
  return new Date(at.getTime() + 8 * HOUR_MS).toISOString().slice(0, 16).replace('T', ' ');
}
