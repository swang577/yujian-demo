import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { dateRange } from './venue-records.policy';
import { presentTables } from './venue-records.sql';

const METRICS = {
  app: 'appBookings',
  desk: 'deskBookings',
  class: 'classEnrollments',
  check_in: 'checkIns',
  cancel: 'cancellations',
  no_show: 'noShows',
} as const;

type Counts = Record<(typeof METRICS)[keyof typeof METRICS] | 'activeUsers', number>;

interface AggregateRow extends Record<keyof typeof METRICS, number> {
  tenant_id: string | null;
  day: string | null;
  all_tenants: number;
  all_days: number;
  active: number;
}

@Injectable()
export class PilotDashboardService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
  ) {}

  async venue(actor: TenantContext, from: string | undefined, to: string | undefined): Promise<Record<string, unknown>> {
    await this.tenancy.assertOperational(actor.tenantId);
    const range = dateRange(from, to);
    const rows = await this.aggregate(range, actor.tenantId);
    return { from: range.from, to: range.to, ...series(rows, range.days, (row) => row.tenant_id === actor.tenantId) };
  }

  async platform(from: string | undefined, to: string | undefined): Promise<Record<string, unknown>> {
    const range = dateRange(from, to);
    const rows = await this.aggregate(range, null);
    const venues = await this.pool.query<{ id: string; display_name: string }>(
      `SELECT id, display_name FROM core_tenancy.merchant WHERE status IN ('verified', 'suspended') ORDER BY display_name, id`,
    );
    return {
      from: range.from,
      to: range.to,
      ...series(rows, range.days, (row) => row.all_tenants === 1),
      venues: venues.rows.map((venue) => ({
        tenantId: venue.id,
        name: venue.display_name,
        ...series(rows, range.days, (row) => row.tenant_id === venue.id),
      })),
    };
  }

  /** Every operational event in the range, counted per (day, venue), per day, per venue and overall. */
  private async aggregate(range: { from: string; to: string }, tenantId: string | null): Promise<AggregateRow[]> {
    const has = await presentTables(this.pool);
    // Columns: tenant_id, at, metric, user_id.
    const events: string[] = [];
    if (has('mod_court_booking.court_booking')) {
      events.push(
        `SELECT tenant_id, created_at, channel, buyer_user_id FROM mod_court_booking.court_booking WHERE status <> 'draft'`,
        `SELECT tenant_id, checked_in_at, 'check_in', buyer_user_id FROM mod_court_booking.court_booking WHERE checked_in_at IS NOT NULL`,
        `SELECT tenant_id, cancelled_at, 'cancel', buyer_user_id FROM mod_court_booking.court_booking WHERE cancelled_at IS NOT NULL`,
      );
    }
    if (has('mod_coaching.lesson_booking')) {
      events.push(
        `SELECT tenant_id, created_at, channel, buyer_user_id FROM mod_coaching.lesson_booking`,
        `SELECT tenant_id, checked_in_at, 'check_in', buyer_user_id FROM mod_coaching.lesson_booking WHERE checked_in_at IS NOT NULL`,
        `SELECT tenant_id, cancelled_at, 'cancel', buyer_user_id FROM mod_coaching.lesson_booking WHERE cancelled_at IS NOT NULL`,
      );
    }
    if (has('mod_classes.enrollment')) {
      events.push(
        `SELECT tenant_id, created_at, 'class', guardian_user_id FROM mod_classes.enrollment`,
        `SELECT tenant_id, cancelled_at, 'cancel', guardian_user_id FROM mod_classes.enrollment WHERE cancelled_at IS NOT NULL`,
        `SELECT a.tenant_id, a.checked_in_at, 'check_in', e.guardian_user_id FROM mod_classes.attendance AS a
           LEFT JOIN mod_classes.enrollment AS e ON e.session_id = a.session_id AND e.member_id = a.member_id`,
      );
    }
    if (has('mod_scheduling.no_show')) {
      // A no-show is not activity, so it carries no account.
      events.push(`SELECT tenant_id, ended_at, 'no_show', NULL::uuid FROM mod_scheduling.no_show WHERE waived_at IS NULL`);
    }
    // Sign-ins belong to no venue; they count toward platform active accounts only.
    if (!tenantId) events.push(`SELECT NULL::uuid, created_at, 'login', user_id FROM core_identity.device_sessions`);
    if (events.length === 0) return [];
    const counts = Object.keys(METRICS)
      .map((metric) => `count(*) FILTER (WHERE metric = '${metric}')::int AS "${metric}"`)
      .join(', ');
    const rows = await this.pool.query<AggregateRow>(
      `WITH event (tenant_id, at, metric, user_id) AS (${events.join(' UNION ALL ')}),
       dated AS (
         SELECT tenant_id, (at AT TIME ZONE 'Asia/Shanghai')::date AS day, metric, user_id FROM event
         WHERE at >= ($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
           AND at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')
           AND ($3::uuid IS NULL OR tenant_id = $3)
       )
       SELECT tenant_id, day::text AS day, GROUPING(tenant_id)::int AS all_tenants, GROUPING(day)::int AS all_days,
              count(DISTINCT user_id)::int AS active, ${counts}
       FROM dated
       GROUP BY GROUPING SETS ((tenant_id, day), (day), (tenant_id), ())`,
      [range.from, range.to, tenantId],
    );
    return rows.rows;
  }
}

function series(rows: readonly AggregateRow[], days: readonly string[], mine: (row: AggregateRow) => boolean) {
  const own = rows.filter(mine);
  const counts = (row: AggregateRow | undefined): Counts => ({
    ...(Object.fromEntries(Object.entries(METRICS).map(([metric, name]) => [name, row?.[metric as keyof typeof METRICS] ?? 0])) as Counts),
    activeUsers: row?.active ?? 0,
  });
  return {
    days: days.map((date) => ({ date, ...counts(own.find((row) => row.all_days === 0 && row.day === date)) })),
    totals: counts(own.find((row) => row.all_days === 1)),
  };
}
