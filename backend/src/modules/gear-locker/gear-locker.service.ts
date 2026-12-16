import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { orderPaidSchema } from '../../contracts/events/platform';
import { PG_POOL } from '../../core/config/tokens';
import type { AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import type { CreateItemInput, PatchItemInput } from './gear-locker.dto';
import { manifest } from './gear-locker.manifest';

const POST_LIMIT = 30;
const HOUR_MS = 60 * 60 * 1000;

interface MemberRef {
  id: string;
  householdId: string;
  accountId: string | null;
  guardianId: string;
  status: string;
}

interface ItemRow {
  id: string;
  household_id: string;
  member_id: string;
  product_id: string | null;
  variant_id: string | null;
  external_label: string | null;
  sport_id: string | null;
  size_label: string;
  since_date: string;
  usage_hours: string;
  health_percent: number;
  notes: string | null;
  source: 'manual' | 'order' | 'import';
  order_id: string | null;
  order_line_id: string | null;
  status: 'active' | 'archived';
  created_at: Date;
  updated_at: Date;
}

interface OrderLine {
  lineId: string;
  memberId: string | null;
  metadata: Record<string, unknown>;
}

const RETURNING = `id, household_id, member_id, product_id, variant_id, external_label, sport_id, size_label,
  since_date::text AS since_date, usage_hours::text AS usage_hours, health_percent, notes,
  source, order_id, order_line_id, status, created_at, updated_at`;

const ITEM_SQL = `SELECT ${RETURNING} FROM mod_gear_locker.locker_item`;

@Injectable()
export class GearLockerService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  onModuleInit(): void {
    this.extensions.registerProfileSection({
      id: manifest.id,
      sections: async () => [{ id: 'gear_locker', title: '装备库' }],
    });
    this.extensions.registerDataExport({
      moduleId: manifest.id,
      exportForUser: (userId) => this.exportForUser(userId),
    });
    this.events.subscribe({
      id: 'gear-locker.order-paid',
      moduleId: manifest.id,
      event: 'order.paid',
      handle: async (payload, _event, client) => {
        await this.onOrderPaid(payload, client as PoolClient);
      },
    });
  }

  async list(user: AuthenticatedUser, memberId: string): Promise<{ memberId: string; items: Record<string, unknown>[] }> {
    await this.authorize(user, memberId, false);
    const rows = await this.pool.query<ItemRow>(
      `${ITEM_SQL} WHERE member_id = $1 AND status = 'active' ORDER BY created_at DESC, id DESC`,
      [memberId],
    );
    return { memberId, items: rows.rows.map((row) => present(row)) };
  }

  async create(user: AuthenticatedUser, memberId: string, input: CreateItemInput): Promise<Record<string, unknown>> {
    const member = await this.authorize(user, memberId, true);
    await this.limits.hit(`gear-locker:create:${user.id}`, POST_LIMIT, HOUR_MS, 'RATE_LIMITED');
    const sinceDate = parseDate(input.sinceDate);
    const usageHours = parseUsageHours(input.usageHours);
    const healthPercent = requireHealth(input.healthPercent);
    const notes = cleanNotes(input.notes);
    const sizeLabel = input.sizeLabel?.trim() ?? '';
    const draft = input.productId
      ? await this.catalogItem(input.productId, input.variantId ?? null)
      : await this.externalItem(input.externalLabel ?? '', input.sportId ?? null);
    const id = randomUUID();
    const created = await withTransaction(this.pool, async (client) => {
      const inserted = await client.query<ItemRow>(
        `INSERT INTO mod_gear_locker.locker_item
           (id, household_id, member_id, product_id, variant_id, external_label, sport_id, size_label,
            since_date, usage_hours, health_percent, notes, source, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'manual', 'active')
         RETURNING ${RETURNING}`,
        [
          id,
          member.householdId,
          member.id,
          draft.productId,
          draft.variantId,
          draft.externalLabel,
          draft.sportId,
          sizeLabel,
          sinceDate,
          usageHours,
          healthPercent,
          notes,
        ],
      );
      const row = inserted.rows[0];
      if (!row) throw new ApiException(500, 'INTERNAL_ERROR');
      await this.publishAdded(client, row);
      return row;
    });
    return present(created);
  }

  async patch(user: AuthenticatedUser, itemId: string, input: PatchItemInput): Promise<Record<string, unknown>> {
    const current = await this.requireActive(itemId);
    await this.authorize(user, current.member_id, true);
    const next = {
      sizeLabel: input.sizeLabel === undefined ? current.size_label : input.sizeLabel.trim(),
      sinceDate: input.sinceDate === undefined ? current.since_date : parseDate(input.sinceDate),
      usageHours: input.usageHours === undefined ? Number(current.usage_hours) : parseUsageHours(input.usageHours),
      healthPercent: input.healthPercent === undefined ? current.health_percent : requireHealth(input.healthPercent),
      notes: input.notes === undefined ? current.notes : cleanNotes(input.notes),
    };
    const changed = changedFields(current, next);
    if (changed.length === 0) return present(current);
    const updated = await withTransaction(this.pool, async (client) => {
      const rows = await client.query<ItemRow>(
        `UPDATE mod_gear_locker.locker_item
         SET size_label = $2, since_date = $3, usage_hours = $4, health_percent = $5, notes = $6, updated_at = now()
         WHERE id = $1 AND status = 'active'
         RETURNING ${RETURNING}`,
        [current.id, next.sizeLabel, next.sinceDate, next.usageHours, next.healthPercent, next.notes],
      );
      const row = rows.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      await this.events.publish(
        'gear.locker_item_updated',
        { itemId: row.id, changedFields: changed, occurredAt: new Date().toISOString() },
        client,
      );
      return row;
    });
    return present(updated);
  }

  async archive(user: AuthenticatedUser, itemId: string): Promise<void> {
    const current = await this.requireActive(itemId);
    await this.authorize(user, current.member_id, true);
    await withTransaction(this.pool, async (client) => {
      const rows = await client.query<{ id: string; member_id: string }>(
        `UPDATE mod_gear_locker.locker_item
         SET status = 'archived', updated_at = now()
         WHERE id = $1 AND status = 'active'
         RETURNING id, member_id`,
        [current.id],
      );
      const row = rows.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      await this.events.publish(
        'gear.locker_item_removed',
        { itemId: row.id, memberId: row.member_id, occurredAt: new Date().toISOString() },
        client,
      );
    });
  }

  private async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const rows = await this.pool.query<{
      id: string;
      member_id: string;
      household_id: string;
      product_id: string | null;
      external_label: string | null;
      sport_id: string | null;
      size_label: string;
      since_date: string;
      usage_hours: string;
      health_percent: number;
      notes: string | null;
      source: string;
      status: string;
    }>(
      `SELECT item.id, item.member_id, item.household_id, item.product_id, item.external_label, item.sport_id,
              item.size_label, item.since_date::text AS since_date, item.usage_hours::text AS usage_hours,
              item.health_percent, item.notes, item.source, item.status
       FROM mod_gear_locker.locker_item item
       JOIN core_profiles.members member ON member.id = item.member_id
       JOIN core_profiles.households household ON household.id = member.household_id
       WHERE household.primary_guardian_account_id = $1 OR member.account_id = $1
       ORDER BY item.created_at ASC, item.id ASC`,
      [userId],
    );
    return {
      items: rows.rows.map((row) => ({
        id: row.id,
        memberId: row.member_id,
        householdId: row.household_id,
        productId: row.product_id,
        externalLabel: row.external_label,
        sportId: row.sport_id,
        sizeLabel: row.size_label,
        sinceDate: row.since_date,
        usageHours: Number(row.usage_hours),
        healthPercent: row.health_percent,
        notes: row.notes,
        source: row.source,
        status: row.status,
      })),
    };
  }

  private async onOrderPaid(payload: unknown, client: PoolClient): Promise<void> {
    const event = orderPaidSchema.parse(payload);
    const gearLines = event.lines.filter((line) => gearProductId(line.metadata) !== null);
    if (gearLines.length === 0) return;
    for (const line of gearLines) {
      await this.insertOrdered(client, event.orderId, event.buyerUserId, event.paidAt, line);
    }
  }

  private async insertOrdered(
    client: PoolClient,
    orderId: string,
    buyerUserId: string | null,
    paidAt: string,
    line: OrderLine,
  ): Promise<void> {
    const productId = gearProductId(line.metadata);
    if (!productId) return;
    const product = await this.publishedProduct(productId, client);
    if (!product) throw new Error('gear product is not published');
    const member = await this.orderMember(client, line.memberId, buyerUserId);
    if (!member) throw new Error('locker member is missing');
    const variantId = uuidOrNull(line.metadata.variantId);
    const sizeLabel = typeof line.metadata.sizeLabel === 'string' ? line.metadata.sizeLabel.trim().slice(0, 40) : '';
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO mod_gear_locker.locker_item
         (id, household_id, member_id, product_id, variant_id, external_label, sport_id, size_label,
          since_date, usage_hours, health_percent, notes, source, order_id, order_line_id, status)
       VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, 0, 100, NULL, 'order', $9, $10, 'active')
       ON CONFLICT (order_line_id) WHERE order_line_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        randomUUID(),
        member.householdId,
        member.id,
        product.productId,
        variantId,
        product.sportId,
        sizeLabel,
        paidAt.slice(0, 10),
        orderId,
        line.lineId,
      ],
    );
    const id = inserted.rows[0]?.id;
    if (!id) return;
    await this.events.publish(
      'gear.locker_item_added',
      {
        itemId: id,
        memberId: member.id,
        householdId: member.householdId,
        productId: product.productId,
        externalLabel: null,
        source: 'order',
        occurredAt: new Date().toISOString(),
      },
      client,
    );
  }

  private async orderMember(client: PoolClient, memberId: string | null, buyerUserId: string | null): Promise<MemberRef | null> {
    if (memberId) {
      const member = await this.loadMember(client, memberId);
      if (!member || member.status === 'archived') return null;
      return member;
    }
    if (!buyerUserId) return null;
    const rows = await client.query<{ id: string; household_id: string; account_id: string | null; guardian_id: string; status: string }>(
      `SELECT m.id, m.household_id, m.account_id, h.primary_guardian_account_id AS guardian_id, m.status::text AS status
       FROM core_profiles.members m
       JOIN core_profiles.households h ON h.id = m.household_id
       WHERE m.account_id = $1 AND m.who = 'self' AND m.status <> 'archived'
       ORDER BY m.created_at ASC
       LIMIT 1`,
      [buyerUserId],
    );
    const row = rows.rows[0];
    return row
      ? { id: row.id, householdId: row.household_id, accountId: row.account_id, guardianId: row.guardian_id, status: row.status }
      : null;
  }

  private async catalogItem(productId: string, variantId: string | null): Promise<{
    productId: string;
    variantId: string | null;
    externalLabel: null;
    sportId: string;
  }> {
    const product = await this.publishedProduct(productId, this.pool);
    if (!product) throw new ApiException(404, 'GEAR_PRODUCT_NOT_FOUND');
    return { productId: product.productId, variantId, externalLabel: null, sportId: product.sportId };
  }

  private async externalItem(label: string, sportId: string | null): Promise<{
    productId: null;
    variantId: null;
    externalLabel: string;
    sportId: string | null;
  }> {
    const externalLabel = label.trim();
    if (!externalLabel) throw new ApiException(400, 'VALIDATION_FAILED');
    if (sportId) {
      const sport = await this.pool.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [sportId]);
      if ((sport.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
    }
    return { productId: null, variantId: null, externalLabel, sportId };
  }

  private async publishedProduct(
    productId: string,
    client: Pool | PoolClient,
  ): Promise<{ productId: string; sportId: string } | null> {
    const port = this.extensions.gearCatalogProducts();
    if (!port) throw new Error('gear catalog port is missing');
    const product = await port.findById(productId, client);
    if (!product || !product.published) return null;
    return { productId: product.productId, sportId: product.sportId };
  }

  private async authorize(user: AuthenticatedUser, memberId: string, write: boolean): Promise<MemberRef> {
    if (!z.uuid().safeParse(memberId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const member = await this.loadMember(this.pool, memberId);
    if (!member || member.status === 'archived') throw new ApiException(404, 'NOT_FOUND');
    if (member.guardianId === user.id || member.accountId === user.id) return member;
    if (await this.coachGrantActive(user.id, member.id)) {
      if (write) throw new ApiException(403, 'LOCKER_MEMBER_FORBIDDEN');
      return member;
    }
    if (user.roles.includes('coach')) throw new ApiException(403, 'COACH_GRANT_INVALID');
    throw new ApiException(403, 'LOCKER_MEMBER_FORBIDDEN');
  }

  private async coachGrantActive(coachId: string, memberId: string): Promise<boolean> {
    const rows = await this.pool.query(
      `SELECT 1 FROM core_profiles.coach_view_grants
       WHERE coach_account_id = $1 AND member_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
      [coachId, memberId],
    );
    return (rows.rowCount ?? 0) > 0;
  }

  private async requireActive(itemId: string): Promise<ItemRow> {
    if (!z.uuid().safeParse(itemId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<ItemRow>(`${ITEM_SQL} WHERE id = $1`, [itemId]);
    const row = rows.rows[0];
    if (!row || row.status !== 'active') throw new ApiException(404, 'NOT_FOUND');
    return row;
  }

  private async loadMember(client: Pool | PoolClient, memberId: string): Promise<MemberRef | null> {
    if (!z.uuid().safeParse(memberId).success) return null;
    const rows = await client.query<{ id: string; household_id: string; account_id: string | null; guardian_id: string; status: string }>(
      `SELECT m.id, m.household_id, m.account_id, h.primary_guardian_account_id AS guardian_id, m.status::text AS status
       FROM core_profiles.members m
       JOIN core_profiles.households h ON h.id = m.household_id
       WHERE m.id = $1`,
      [memberId],
    );
    const row = rows.rows[0];
    if (!row) return null;
    return { id: row.id, householdId: row.household_id, accountId: row.account_id, guardianId: row.guardian_id, status: row.status };
  }

  private async publishAdded(client: PoolClient, row: ItemRow): Promise<void> {
    await this.events.publish(
      'gear.locker_item_added',
      {
        itemId: row.id,
        memberId: row.member_id,
        householdId: row.household_id,
        productId: row.product_id,
        externalLabel: row.external_label,
        source: row.source,
        occurredAt: new Date().toISOString(),
      },
      client,
    );
  }
}

function present(row: ItemRow): Record<string, unknown> {
  return {
    id: row.id,
    memberId: row.member_id,
    householdId: row.household_id,
    productId: row.product_id,
    variantId: row.variant_id,
    externalLabel: row.external_label,
    sportId: row.sport_id,
    sizeLabel: row.size_label,
    sinceDate: row.since_date,
    usageHours: Number(row.usage_hours),
    healthPercent: row.health_percent,
    notes: row.notes,
    source: row.source,
    orderId: row.order_id,
    orderLineId: row.order_line_id,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function changedFields(
  current: ItemRow,
  next: { sizeLabel: string; sinceDate: string; usageHours: number; healthPercent: number; notes: string | null },
): string[] {
  const changed: string[] = [];
  if (next.sizeLabel !== current.size_label) changed.push('sizeLabel');
  if (next.sinceDate !== current.since_date) changed.push('sinceDate');
  if (next.usageHours !== Number(current.usage_hours)) changed.push('usageHours');
  if (next.healthPercent !== current.health_percent) changed.push('healthPercent');
  if (next.notes !== current.notes) changed.push('notes');
  return changed;
}

function gearProductId(metadata: Record<string, unknown>): string | null {
  return uuidOrNull(metadata.gearProductId);
}

function uuidOrNull(value: unknown): string | null {
  return typeof value === 'string' && z.uuid().safeParse(value).success ? value : null;
}

function requireHealth(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 100) throw new ApiException(400, 'VALIDATION_FAILED');
  return value;
}

function parseUsageHours(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 999999.9) throw new ApiException(400, 'VALIDATION_FAILED');
  const scaled = Math.round(value * 10);
  if (Math.abs(value * 10 - scaled) > 1e-6) throw new ApiException(400, 'VALIDATION_FAILED');
  return scaled / 10;
}

function parseDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiException(400, 'VALIDATION_FAILED');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  return value;
}

function cleanNotes(value: string | null | undefined): string | null {
  if (value == null) return null;
  const notes = value.trim();
  return notes.length > 0 ? notes : null;
}
