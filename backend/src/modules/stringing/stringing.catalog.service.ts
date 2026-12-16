import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { ApiException } from '../../core/kernel/http/api.exception';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import type { StringView, VenueSettings, VenueView } from './stringing.dto';
import { asVenue, locationNames, requireUuid } from './stringing.tx';

interface VenueRow {
  location_id: string;
  tenant_id: string;
  enabled: boolean;
  suspended: boolean;
  labour_fee_fen: number;
  turnaround_hours: number;
  drop_off_days: number;
  collect_days: number;
  note: string | null;
}

interface StringRow {
  id: string;
  location_id: string;
  brand: string;
  name: string;
  price_fen: number;
  tension_min_lbs: string;
  tension_max_lbs: string;
  active: boolean;
}

interface StringInput {
  brand: string;
  name: string;
  priceFen: number;
  tensionMinLbs: number;
  tensionMaxLbs: number;
}

/** Open to the public: the venue switched it on, the platform has not stopped it and the merchant is verified. */
export const OPEN_VENUE = `v.enabled AND NOT v.suspended
  AND EXISTS (SELECT 1 FROM core_tenancy.merchant AS m WHERE m.id = v.tenant_id AND m.status = 'verified')`;

/** The venue's settings and price list, and the platform's switch over them. */
@Injectable()
export class StringingCatalogService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
  ) {}

  async publicVenues(): Promise<{ items: VenueView[] }> {
    const rows = await this.pool.query<VenueRow>(
      `SELECT v.* FROM mod_stringing.venue AS v WHERE ${OPEN_VENUE} ORDER BY v.location_id LIMIT 500`,
    );
    return { items: await this.present(rows.rows) };
  }

  async publicPriceList(locationId: string): Promise<VenueView & { strings: StringView[] }> {
    requireUuid(locationId);
    const found = await this.pool.query<VenueRow>(
      `SELECT v.* FROM mod_stringing.venue AS v WHERE v.location_id = $1 AND ${OPEN_VENUE}`,
      [locationId],
    );
    const [venue] = await this.present(found.rows);
    if (!venue) throw new ApiException(404, 'NOT_FOUND');
    return { ...venue, strings: await this.stringRows(this.pool, locationId, true) };
  }

  async priceList(actor: TenantContext, locationId: string): Promise<VenueView & { strings: StringView[] }> {
    requireUuid(locationId);
    const found = await asVenue(this.pool, actor.tenantId, async (client) => {
      const venue = await client.query<VenueRow>(`SELECT * FROM mod_stringing.venue WHERE location_id = $1`, [locationId]);
      return { venue: venue.rows, strings: await this.stringRows(client, locationId, false) };
    });
    const [venue] = await this.present(found.venue);
    if (!venue) throw new ApiException(404, 'NOT_FOUND');
    return { ...venue, strings: found.strings };
  }

  async saveVenue(actor: TenantContext, locationId: string, input: VenueSettings): Promise<VenueView> {
    requireUuid(locationId);
    await this.tenancy.assertOperational(actor.tenantId);
    const owned = await this.pool.query(`SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`, [
      locationId,
      actor.tenantId,
    ]);
    if (owned.rowCount === 0) throw new ApiException(404, 'NOT_FOUND');
    const saved = await asVenue(this.pool, actor.tenantId, async (client) => {
      const rows = await client.query<VenueRow>(
        `INSERT INTO mod_stringing.venue
          (location_id, tenant_id, enabled, labour_fee_fen, turnaround_hours, drop_off_days, collect_days, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (location_id) DO UPDATE SET enabled = $3, labour_fee_fen = $4, turnaround_hours = $5,
           drop_off_days = $6, collect_days = $7, note = $8, updated_at = now()
         RETURNING *`,
        [
          locationId,
          actor.tenantId,
          input.enabled,
          input.labourFeeFen,
          input.turnaroundHours,
          input.dropOffDays,
          input.collectDays,
          input.note ?? null,
        ],
      );
      await this.record(client, actor, 'stringing.venue_saved', locationId, { ...input });
      return rows.rows;
    });
    const [venue] = await this.present(saved);
    return venue as VenueView;
  }

  async addString(actor: TenantContext, locationId: string, input: StringInput): Promise<StringView> {
    requireUuid(locationId);
    assertRange(input.tensionMinLbs, input.tensionMaxLbs);
    await this.tenancy.assertOperational(actor.tenantId);
    return asVenue(this.pool, actor.tenantId, async (client) => {
      const venue = await client.query(`SELECT 1 FROM mod_stringing.venue WHERE location_id = $1`, [locationId]);
      // Settings first: the labour fee and turnaround belong to every price on the list.
      if (venue.rowCount === 0) throw new ApiException(404, 'NOT_FOUND');
      const rows = await client.query<StringRow>(
        `INSERT INTO mod_stringing.string_option
          (id, tenant_id, location_id, brand, name, price_fen, tension_min_lbs, tension_max_lbs)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [randomUUID(), actor.tenantId, locationId, input.brand, input.name, input.priceFen, input.tensionMinLbs, input.tensionMaxLbs],
      );
      const view = presentString(rows.rows[0] as StringRow);
      await this.record(client, actor, 'stringing.string_saved', view.id, { priceFen: view.priceFen });
      return view;
    });
  }

  async updateString(actor: TenantContext, stringId: string, input: Partial<StringInput> & { active?: boolean }): Promise<StringView> {
    requireUuid(stringId);
    await this.tenancy.assertOperational(actor.tenantId);
    return asVenue(this.pool, actor.tenantId, async (client) => {
      const found = await client.query<StringRow>(`SELECT * FROM mod_stringing.string_option WHERE id = $1 FOR UPDATE`, [stringId]);
      const current = found.rows[0];
      if (!current) throw new ApiException(404, 'NOT_FOUND');
      const next = { ...presentString(current), ...input };
      assertRange(next.tensionMinLbs, next.tensionMaxLbs);
      const rows = await client.query<StringRow>(
        `UPDATE mod_stringing.string_option SET brand = $2, name = $3, price_fen = $4, tension_min_lbs = $5, tension_max_lbs = $6,
           active = $7, updated_at = now() WHERE id = $1 RETURNING *`,
        [stringId, next.brand, next.name, next.priceFen, next.tensionMinLbs, next.tensionMaxLbs, next.active],
      );
      await this.record(client, actor, 'stringing.string_saved', stringId, { priceFen: next.priceFen, active: next.active });
      return presentString(rows.rows[0] as StringRow);
    });
  }

  async platformVenues(tenantId: string | undefined): Promise<{ items: VenueView[] }> {
    if (tenantId) requireUuid(tenantId);
    const rows = await this.pool.query<VenueRow>(
      `SELECT * FROM mod_stringing.venue WHERE $1::uuid IS NULL OR tenant_id = $1 ORDER BY tenant_id, location_id LIMIT 500`,
      [tenantId ?? null],
    );
    return { items: await this.present(rows.rows) };
  }

  async suspend(adminId: string, locationId: string, input: { suspended: boolean; reason: string }): Promise<VenueView> {
    requireUuid(locationId);
    const rows = await this.pool.query<VenueRow>(
      `UPDATE mod_stringing.venue SET suspended = $2, suspend_reason = CASE WHEN $2 THEN $3 END, updated_at = now()
       WHERE location_id = $1 RETURNING *`,
      [locationId, input.suspended, input.reason],
    );
    const [venue] = await this.present(rows.rows);
    if (!venue) throw new ApiException(404, 'NOT_FOUND');
    await this.audit.append({
      actorType: 'admin',
      actorId: adminId,
      action: input.suspended ? 'admin.stringing_suspended' : 'admin.stringing_restored',
      targetType: 'stringing_venue',
      targetId: locationId,
      metadata: { reason: input.reason },
    });
    return venue;
  }

  private async present(rows: readonly VenueRow[]): Promise<VenueView[]> {
    const names = await locationNames(this.pool, rows.map((row) => row.location_id));
    return rows.map((row) => ({
      locationId: row.location_id,
      tenantId: row.tenant_id,
      locationName: names.get(row.location_id) ?? '',
      enabled: row.enabled,
      suspended: row.suspended,
      labourFeeFen: row.labour_fee_fen,
      turnaroundHours: row.turnaround_hours,
      dropOffDays: row.drop_off_days,
      collectDays: row.collect_days,
      note: row.note,
    }));
  }

  private async stringRows(db: Pool | PoolClient, locationId: string, activeOnly: boolean): Promise<StringView[]> {
    const rows = await db.query<StringRow>(
      `SELECT * FROM mod_stringing.string_option WHERE location_id = $1 AND (active OR NOT $2) ORDER BY brand, name, id`,
      [locationId, activeOnly],
    );
    return rows.rows.map(presentString);
  }

  private async record(
    client: PoolClient,
    actor: TenantContext,
    action: string,
    targetId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.append({
      actorType: 'staff',
      actorId: actor.userId,
      action,
      targetType: 'stringing',
      targetId,
      metadata: { tenantId: actor.tenantId, ...metadata },
      client,
    });
  }
}

function assertRange(min: number, max: number): void {
  if (max < min) throw new ApiException(400, 'VALIDATION_FAILED');
}

function presentString(row: StringRow): StringView {
  return {
    id: row.id,
    locationId: row.location_id,
    brand: row.brand,
    name: row.name,
    priceFen: row.price_fen,
    tensionMinLbs: Number(row.tension_min_lbs),
    tensionMaxLbs: Number(row.tension_max_lbs),
    active: row.active,
  };
}
