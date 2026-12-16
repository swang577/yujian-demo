import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { PG_POOL } from '../../core/config/tokens';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { shanghaiDay } from '../../core/kernel/security/hash';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { manifest } from './merchant-reports.manifest';
import {
  canReadOperations,
  canReadRevenue,
  EXPORT_WINDOW_MS,
  EXPORTS_PER_HOUR,
  isRealDate,
  reportRangeError,
  revenueCsv,
  type RevenueRow,
  type TopUpRow,
} from './merchant-reports.policy';
import {
  applyAttendanceCheckedIn,
  applyBookingCheckedIn,
  applyOfflinePayment,
  applyOrderPaid,
  applyOrderRefunded,
  applyPackageDebited,
  applyPackagePurchased,
  collectUtilization,
  loadCoach,
  locationBelongs,
  readAttendance,
  readLiability,
  readRevenue,
  relationExists,
} from './merchant-reports.rollup';
import { readPrepaid } from './merchant-reports.prepaid';
import { assumeMerchantReportsRole, withMerchantReportsTransaction } from './merchant-reports.tx';

@Injectable()
export class MerchantReportsService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.pool.query('SELECT mod_merchant_reports.refresh_views()');
    for (const event of manifest.subscribes) {
      this.events.subscribe({
        id: `merchant-reports.${event}`,
        moduleId: manifest.id,
        event,
        handle: async (payload, _domainEvent, client) => {
          await this.consume(event, payload, client as PoolClient);
        },
      });
    }
  }

  async revenue(actor: TenantContext, from: string | undefined, to: string | undefined, granularity: string | undefined) {
    this.assertRevenue(actor);
    const range = this.range(from, to);
    this.dayGranularity(granularity);
    const rows = await this.readAsRole(actor.tenantId, (client) => readRevenue(client, actor.tenantId, range.from, range.to));
    return {
      from: range.from,
      to: range.to,
      granularity: 'day' as const,
      rows,
      totals: totalsOf(rows),
      prepaid: await readPrepaid(this.pool, actor.tenantId, range.from, range.to, totalsOf(rows)),
    };
  }

  async exportRevenue(actor: TenantContext, from: string | undefined, to: string | undefined, granularity: string | undefined): Promise<string> {
    this.assertRevenue(actor);
    const range = this.range(from, to);
    this.dayGranularity(granularity);
    await this.limits.hit(`merchant-reports:export:${actor.tenantId}`, EXPORTS_PER_HOUR, EXPORT_WINDOW_MS, 'RATE_LIMITED');
    const rows = await this.readAsRole(actor.tenantId, (client) => readRevenue(client, actor.tenantId, range.from, range.to));
    const totals = totalsOf(rows);
    const prepaid = await readPrepaid(this.pool, actor.tenantId, range.from, range.to, totals);
    const topUps: TopUpRow[] = prepaid.days
      .filter((day) => day.cardTopUpFen > 0)
      .map((day) => ({ date: day.date, source: 'member_card_topup', grossFen: day.cardTopUpFen, refundFen: 0, netFen: day.cardTopUpFen, originalPaidAt: null }));
    return revenueCsv([...rows, ...topUps].sort((a, b) => a.date.localeCompare(b.date)));
  }

  async heatmap(actor: TenantContext, from: string | undefined, to: string | undefined, locationId: string | undefined) {
    this.assertOperations(actor);
    const range = this.range(from, to);
    const location = this.optionalUuid(locationId);
    return withMerchantReportsTransaction(this.pool, actor.tenantId, async (client) => {
      if (!(await relationExists(client, 'mod_merchant_reports.v_slot_utilization'))) {
        throw new ApiException(409, 'MODULE_NOT_ENABLED');
      }
      if (location && !(await locationBelongs(client, actor.tenantId, location))) throw new ApiException(404, 'LOCATION_NOT_FOUND');
      const coach = actor.role === 'coach' ? await loadCoach(client, actor.tenantId, actor.membershipId) : null;
      if (actor.role === 'coach' && !coach?.resourceId) {
        return { from: range.from, to: range.to, resources: [] };
      }
      await assumeMerchantReportsRole(client);
      const resources = await collectUtilization(
        client,
        actor.tenantId,
        range.from,
        range.to,
        coach?.resourceId ?? null,
        location,
      );
      if (!resources) throw new ApiException(409, 'MODULE_NOT_ENABLED');
      return { from: range.from, to: range.to, resources };
    });
  }

  async attendance(actor: TenantContext, from: string | undefined, to: string | undefined) {
    this.assertOperations(actor);
    const range = this.range(from, to);
    return withMerchantReportsTransaction(this.pool, actor.tenantId, async (client) => {
      const coach = actor.role === 'coach' ? await loadCoach(client, actor.tenantId, actor.membershipId) : null;
      if (actor.role === 'coach' && !coach) return { from: range.from, to: range.to, rows: [] };
      await assumeMerchantReportsRole(client);
      const rows = await readAttendance(client, range.from, range.to, coach?.id ?? null);
      return { from: range.from, to: range.to, rows: rows ?? [] };
    });
  }

  async packageLiability(actor: TenantContext, asOf: string | undefined) {
    this.assertRevenue(actor);
    const day = asOf === undefined || asOf === '' ? shanghaiDay() : asOf;
    if (!isRealDate(day)) throw new ApiException(400, 'VALIDATION_FAILED');
    const report = await this.readAsRole(actor.tenantId, (client) => readLiability(client));
    const empty = { memberPackagesActive: 0, sessionsOutstanding: 0, displayValueFen: 0, products: [] };
    return { asOf: day, ...(report ?? empty) };
  }

  private async consume(event: string, payload: unknown, client: PoolClient): Promise<void> {
    switch (event) {
      case 'order.paid':
        await applyOrderPaid(client, payload);
        return;
      case 'order.refunded':
        await applyOrderRefunded(client, payload);
        return;
      case 'frontdesk.offline_payment_recorded':
        await applyOfflinePayment(client, payload);
        return;
      case 'booking.checked_in':
        await applyBookingCheckedIn(client, payload);
        return;
      case 'attendance.checked_in':
        await applyAttendanceCheckedIn(client, payload);
        return;
      case 'package.purchased':
        await applyPackagePurchased(client, payload);
        return;
      case 'package.debited':
        await applyPackageDebited(client, payload);
        return;
      default:
        throw new ApiException(400, 'VALIDATION_FAILED');
    }
  }

  private assertRevenue(actor: TenantContext): void {
    if (!canReadRevenue(actor.role)) throw new ApiException(403, 'FORBIDDEN');
  }

  private assertOperations(actor: TenantContext): void {
    if (!canReadOperations(actor.role)) throw new ApiException(403, 'FORBIDDEN');
  }

  private range(from: string | undefined, to: string | undefined): { from: string; to: string } {
    const problem = reportRangeError(from, to);
    if (problem || !from || !to) throw new ApiException(400, problem ?? 'VALIDATION_FAILED');
    return { from, to };
  }

  private dayGranularity(value: string | undefined): void {
    if (value !== undefined && value !== '' && value !== 'day') throw new ApiException(400, 'VALIDATION_FAILED');
  }

  private optionalUuid(value: string | undefined): string | null {
    if (value === undefined || value === '') return null;
    if (!z.uuid().safeParse(value).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return value;
  }

  private readAsRole<T>(tenantId: string, read: (client: PoolClient) => Promise<T>): Promise<T> {
    return withMerchantReportsTransaction(this.pool, tenantId, async (client) => {
      await assumeMerchantReportsRole(client);
      return read(client);
    });
  }
}

function totalsOf(rows: readonly RevenueRow[]): { platform: number; frontDesk: number } {
  return {
    platform: rows.filter((row) => row.source === 'platform').reduce((sum, row) => sum + row.netFen, 0),
    frontDesk: rows.filter((row) => row.source === 'front_desk').reduce((sum, row) => sum + row.netFen, 0),
  };
}
