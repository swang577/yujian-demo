import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { attendanceCheckedInSchema } from '../../contracts/events/classes';
import { bookingCheckedInSchema } from '../../contracts/events/court-booking';
import { frontDeskOfflinePaymentRecordedSchema } from '../../contracts/events/front-desk';
import { packageDebitedSchema, packagePurchasedSchema } from '../../contracts/events/packages';
import { orderPaidSchema, orderRefundedSchema } from '../../contracts/events/platform';
import { ApiException } from '../../core/kernel/http/api.exception';
import {
  businessDate,
  hoursFromMinutes,
  maskUserId,
  mergeSource,
  revenueSource,
  sliceSlotHours,
  utilizationRatio,
  type RevenueRow,
} from './merchant-reports.policy';

type RevenueSource = 'platform' | 'front_desk';

interface PaymentInput {
  tenantId: string;
  orderId: string;
  source: RevenueSource;
  grossFen: number;
  businessDate: string;
  originalPaidAt: string;
  buyerLast4: string | null;
}

interface PaymentRow {
  id: string;
  tenant_id: string;
  source: RevenueSource;
  gross_fen: number;
  business_date: string;
  original_paid_at: Date | null;
}

interface OrderFacts {
  payableFen: number;
  paidAt: Date | null;
  paymentMethod: string | null;
  metadataSource: string | null;
}

export interface HourBucket {
  hour: number;
  bookedHours: number;
  availableHours: number;
  ratio: number | null;
}

export interface ResourceHeatmap {
  resourceId: string;
  hours: HourBucket[];
}

export async function applyOrderPaid(client: PoolClient, payload: unknown): Promise<void> {
  const parsed = orderPaidSchema.safeParse(payload);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  const event = parsed.data;
  const order = await loadOrder(client, event.orderId);
  const linked = await frontDeskLinked(client, event.orderId);
  const metadataTenant = event.lines
    .map((line) => tenantFromMetadata(line.metadata))
    .find((tenantId): tenantId is string => tenantId !== null);
  const tenantId = (await linkTenant(client, event.orderId)) ?? metadataTenant ?? null;
  if (!tenantId) return;
  const grossFromLines = event.lines.reduce((sum, line) => sum + line.amountFen, 0);
  const grossFen = grossFromLines > 0 ? grossFromLines : (order?.payableFen ?? 0);
  if (grossFen <= 0) return;
  await upsertPayment(client, {
    tenantId,
    orderId: event.orderId,
    source: revenueSource({
      linked,
      metadataSource: order?.metadataSource ?? null,
      provider: event.provider,
      paymentMethod: order?.paymentMethod ?? null,
    }),
    grossFen,
    businessDate: businessDate(event.paidAt),
    originalPaidAt: event.paidAt,
    buyerLast4: maskUserId(event.buyerUserId),
  });
}

export async function applyOfflinePayment(client: PoolClient, payload: unknown): Promise<void> {
  const parsed = frontDeskOfflinePaymentRecordedSchema.safeParse(payload);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  const event = parsed.data;
  await upsertPayment(client, {
    tenantId: event.tenantId,
    orderId: event.orderId,
    source: 'front_desk',
    grossFen: event.amountFen,
    businessDate: businessDate(event.occurredAt),
    originalPaidAt: event.occurredAt,
    buyerLast4: null,
  });
}

export async function applyOrderRefunded(client: PoolClient, payload: unknown): Promise<void> {
  const parsed = orderRefundedSchema.safeParse(payload);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  const event = parsed.data;
  const payment = await loadPayment(client, event.orderId);
  const order = payment ? null : await loadOrder(client, event.orderId);
  const linked = payment ? payment.source === 'front_desk' : await frontDeskLinked(client, event.orderId);
  const tenantId = payment?.tenant_id ?? (await linkTenant(client, event.orderId));
  if (!tenantId) return;
  const source = payment?.source ?? revenueSource({
    linked,
    metadataSource: order?.metadataSource ?? null,
    provider: null,
    paymentMethod: order?.paymentMethod ?? null,
  });
  const originalPaidAt = payment?.original_paid_at ? payment.original_paid_at.toISOString() : order?.paidAt ? order.paidAt.toISOString() : null;
  const inserted = await client.query(
    `INSERT INTO mod_merchant_reports.revenue_detail_line
      (id, tenant_id, order_id, refund_id, entry_kind, business_date, source, gross_fen, refund_fen, original_paid_at, refund_at)
     VALUES ($1, $2, $3, $4, 'refund', $5::date, $6, 0, $7, $8, $9)
     ON CONFLICT ON CONSTRAINT revenue_detail_line_uq DO NOTHING
     RETURNING id`,
    [
      randomUUID(),
      tenantId,
      event.orderId,
      event.refundId,
      businessDate(event.occurredAt),
      source,
      event.amountFen,
      originalPaidAt,
      event.occurredAt,
    ],
  );
  if ((inserted.rowCount ?? 0) === 0) return;
  await addRollup(client, tenantId, businessDate(event.occurredAt), source, 0, event.amountFen);
}

export async function applyBookingCheckedIn(client: PoolClient, payload: unknown): Promise<void> {
  const parsed = bookingCheckedInSchema.safeParse(payload);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  await setTenant(client, parsed.data.tenantId);
  const day = businessDate(parsed.data.checkedInAt);
  await collectUtilization(client, parsed.data.tenantId, day, day, null, null);
}

export async function applyAttendanceCheckedIn(client: PoolClient, payload: unknown): Promise<void> {
  const parsed = attendanceCheckedInSchema.safeParse(payload);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  await setTenant(client, parsed.data.tenantId);
  await refreshAttendanceRollup(client, parsed.data.tenantId, businessDate(parsed.data.checkedInAt));
}

export async function applyPackagePurchased(client: PoolClient, payload: unknown): Promise<void> {
  const parsed = packagePurchasedSchema.safeParse(payload);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  await setTenant(client, parsed.data.tenantId);
  await refreshLiabilitySnapshot(client, parsed.data.tenantId, businessDate(new Date().toISOString()));
}

export async function applyPackageDebited(client: PoolClient, payload: unknown): Promise<void> {
  const parsed = packageDebitedSchema.safeParse(payload);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  if (!(await relationExists(client, 'mod_packages.member_package'))) return;
  const rows = await client.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM mod_packages.member_package WHERE id = $1`,
    [parsed.data.memberPackageId],
  );
  const tenantId = rows.rows[0]?.tenant_id;
  if (!tenantId) return;
  await setTenant(client, tenantId);
  await refreshLiabilitySnapshot(client, tenantId, businessDate(new Date().toISOString()));
}

export async function collectUtilization(
  client: PoolClient,
  tenantId: string,
  from: string,
  to: string,
  resourceId: string | null,
  locationId: string | null,
): Promise<ResourceHeatmap[] | null> {
  if (!(await relationExists(client, 'mod_merchant_reports.v_slot_utilization'))) return null;
  const range = shanghaiBounds(from, to);
  const slots = await client.query<{ resource_id: string; start_at: Date; end_at: Date; status: string }>(
    `SELECT resource_id, start_at, end_at, status
     FROM mod_merchant_reports.v_slot_utilization
     WHERE start_at < $2 AND end_at > $1
       AND ($3::uuid IS NULL OR resource_id = $3)
       AND ($4::uuid IS NULL OR location_id = $4)`,
    [range.start, range.end, resourceId, locationId],
  );
  const perDay = new Map<string, { available: number; booked: number }>();
  const perHour = new Map<string, Map<number, { available: number; booked: number }>>();
  for (const slot of slots.rows) {
    const countsAvailable = slot.status === 'free' || slot.status === 'held' || slot.status === 'booked';
    if (!countsAvailable) continue;
    const booked = slot.status === 'booked';
    for (const slice of sliceSlotHours(new Date(slot.start_at), new Date(slot.end_at))) {
      if (slice.date < from || slice.date > to) continue;
      const dayKey = `${slot.resource_id}|${slice.date}|${slice.hour}`;
      const day = perDay.get(dayKey) ?? { available: 0, booked: 0 };
      day.available += slice.minutes;
      if (booked) day.booked += slice.minutes;
      perDay.set(dayKey, day);
      const hours = perHour.get(slot.resource_id) ?? new Map<number, { available: number; booked: number }>();
      const hour = hours.get(slice.hour) ?? { available: 0, booked: 0 };
      hour.available += slice.minutes;
      if (booked) hour.booked += slice.minutes;
      hours.set(slice.hour, hour);
      perHour.set(slot.resource_id, hours);
    }
  }
  for (const [key, minutes] of perDay) {
    const [resource, date, hour] = key.split('|');
    if (!resource || !date || hour === undefined) continue;
    const availableMinutes = Math.round(minutes.available);
    const bookedMinutes = Math.min(Math.round(minutes.booked), availableMinutes);
    await client.query(
      `INSERT INTO mod_merchant_reports.hourly_utilization_rollup
        (tenant_id, resource_id, business_date, hour_local, available_minutes, booked_minutes)
       VALUES ($1, $2, $3::date, $4, $5, $6)
       ON CONFLICT (tenant_id, resource_id, business_date, hour_local)
       DO UPDATE SET available_minutes = EXCLUDED.available_minutes, booked_minutes = EXCLUDED.booked_minutes`,
      [tenantId, resource, date, Number(hour), availableMinutes, bookedMinutes],
    );
  }
  return [...perHour.keys()].sort().map((resource) => ({
    resourceId: resource,
    hours: Array.from({ length: 24 }, (_, hour) => {
      const bucket = perHour.get(resource)?.get(hour) ?? { available: 0, booked: 0 };
      const availableMinutes = Math.round(bucket.available);
      const bookedMinutes = Math.min(Math.round(bucket.booked), availableMinutes);
      return {
        hour,
        bookedHours: hoursFromMinutes(bookedMinutes),
        availableHours: hoursFromMinutes(availableMinutes),
        ratio: utilizationRatio(bookedMinutes, availableMinutes),
      };
    }),
  }));
}

export async function readRevenue(client: PoolClient, tenantId: string, from: string, to: string): Promise<RevenueRow[]> {
  const rows = await client.query<{
    business_date: string;
    source: string;
    gross_fen: number;
    refund_fen: number;
    original_paid_at: Date | null;
  }>(
    `SELECT business_date::text AS business_date,
            source,
            SUM(gross_fen)::int AS gross_fen,
            SUM(refund_fen)::int AS refund_fen,
            CASE WHEN COUNT(DISTINCT original_paid_at) = 1 THEN MIN(original_paid_at) ELSE NULL END AS original_paid_at
     FROM mod_merchant_reports.revenue_detail_line
     WHERE tenant_id = $1 AND business_date BETWEEN $2::date AND $3::date
     GROUP BY business_date, source
     ORDER BY business_date, source`,
    [tenantId, from, to],
  );
  return rows.rows.map((row) => {
    const grossFen = Number(row.gross_fen);
    const refundFen = Number(row.refund_fen);
    return {
      date: row.business_date,
      source: row.source === 'front_desk' ? 'front_desk' : 'platform',
      grossFen,
      refundFen,
      netFen: grossFen - refundFen,
      originalPaidAt: row.original_paid_at ? new Date(row.original_paid_at).toISOString() : null,
    };
  });
}

export interface AttendanceRow {
  date: string;
  sessionsCount: number;
  enrolledCount: number;
  checkinsCount: number;
  missedCount: number;
}

export async function readAttendance(
  client: PoolClient,
  from: string,
  to: string,
  coachProfileId: string | null,
): Promise<AttendanceRow[] | null> {
  if (!(await relationExists(client, 'mod_merchant_reports.v_attendance_session'))) return null;
  const rows = await client.query<{
    business_date: string;
    sessions_count: number;
    enrolled_count: number;
    checkins_count: number;
    missed_count: number;
  }>(
    `SELECT business_date::text AS business_date,
            count(*)::int AS sessions_count,
            COALESCE(SUM(enrolled_count), 0)::int AS enrolled_count,
            COALESCE(SUM(checkins_count), 0)::int AS checkins_count,
            COALESCE(SUM(GREATEST(enrolled_count - checkins_count, 0)), 0)::int AS missed_count
     FROM mod_merchant_reports.v_attendance_session
     WHERE business_date BETWEEN $1::date AND $2::date
       AND ($3::uuid IS NULL OR coach_profile_id = $3)
     GROUP BY business_date
     ORDER BY business_date`,
    [from, to, coachProfileId],
  );
  return rows.rows.map((row) => ({
    date: row.business_date,
    sessionsCount: Number(row.sessions_count),
    enrolledCount: Number(row.enrolled_count),
    checkinsCount: Number(row.checkins_count),
    missedCount: Number(row.missed_count),
  }));
}

export interface LiabilityProduct {
  productId: string;
  memberPackagesActive: number;
  sessionsOutstanding: number;
  displayValueFen: number;
}

export interface LiabilityReport {
  memberPackagesActive: number;
  sessionsOutstanding: number;
  displayValueFen: number;
  products: LiabilityProduct[];
}

export async function readLiability(client: PoolClient): Promise<LiabilityReport | null> {
  if (!(await relationExists(client, 'mod_merchant_reports.v_package_liability'))) return null;
  const rows = await client.query<{
    product_id: string;
    member_packages_active: number;
    sessions_outstanding: number;
    display_value_fen: number;
  }>(
    `SELECT product_id::text AS product_id,
            count(*)::int AS member_packages_active,
            COALESCE(SUM(session_balance), 0)::int AS sessions_outstanding,
            COALESCE(SUM((price_fen / session_count) * session_balance), 0)::int AS display_value_fen
     FROM mod_merchant_reports.v_package_liability
     GROUP BY product_id
     ORDER BY product_id`,
  );
  const products = rows.rows.map((row) => ({
    productId: row.product_id,
    memberPackagesActive: Number(row.member_packages_active),
    sessionsOutstanding: Number(row.sessions_outstanding),
    displayValueFen: Number(row.display_value_fen),
  }));
  return {
    memberPackagesActive: products.reduce((sum, product) => sum + product.memberPackagesActive, 0),
    sessionsOutstanding: products.reduce((sum, product) => sum + product.sessionsOutstanding, 0),
    displayValueFen: products.reduce((sum, product) => sum + product.displayValueFen, 0),
    products,
  };
}

export async function loadCoach(
  client: PoolClient,
  tenantId: string,
  membershipId: string,
): Promise<{ id: string; resourceId: string | null } | null> {
  if (!(await relationExists(client, 'mod_coaching.coach_profile'))) return null;
  const rows = await client.query<{ id: string; resource_id: string | null }>(
    `SELECT id, resource_id
     FROM mod_coaching.coach_profile
     WHERE tenant_id = $1 AND staff_membership_id = $2 AND status = 'active'`,
    [tenantId, membershipId],
  );
  const row = rows.rows[0];
  if (!row) return null;
  return { id: row.id, resourceId: row.resource_id };
}

export async function locationBelongs(client: PoolClient, tenantId: string, locationId: string): Promise<boolean> {
  const rows = await client.query(`SELECT 1 FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`, [locationId, tenantId]);
  return (rows.rowCount ?? 0) > 0;
}

async function upsertPayment(client: PoolClient, input: PaymentInput): Promise<void> {
  const inserted = await client.query(
    `INSERT INTO mod_merchant_reports.revenue_detail_line
      (id, tenant_id, order_id, entry_kind, business_date, source, gross_fen, refund_fen, original_paid_at, buyer_user_id_last4)
     VALUES ($1, $2, $3, 'payment', $4::date, $5, $6, 0, $7, $8)
     ON CONFLICT ON CONSTRAINT revenue_detail_line_uq DO NOTHING
     RETURNING id`,
    [randomUUID(), input.tenantId, input.orderId, input.businessDate, input.source, input.grossFen, input.originalPaidAt, input.buyerLast4],
  );
  if ((inserted.rowCount ?? 0) > 0) {
    await addRollup(client, input.tenantId, input.businessDate, input.source, input.grossFen, 0);
    await stampRefundPaidAt(client, input.orderId, input.originalPaidAt);
    return;
  }
  const existing = await loadPayment(client, input.orderId);
  if (!existing || existing.tenant_id !== input.tenantId) return;
  const source = mergeSource(existing.source, input.source);
  let gross = existing.gross_fen;
  let date = existing.business_date;
  let currentSource = existing.source;
  if (currentSource !== source || date !== input.businessDate) {
    await addRollup(client, existing.tenant_id, date, currentSource, -gross, 0);
    await addRollup(client, input.tenantId, input.businessDate, source, gross, 0);
    if (currentSource !== source) await moveRefundSource(client, input.tenantId, input.orderId, currentSource, source);
    date = input.businessDate;
    currentSource = source;
  }
  if (gross !== input.grossFen) {
    await addRollup(client, input.tenantId, date, currentSource, input.grossFen - gross, 0);
    gross = input.grossFen;
  }
  await client.query(
    `UPDATE mod_merchant_reports.revenue_detail_line
     SET business_date = $2::date, source = $3, gross_fen = $4, original_paid_at = $5,
         buyer_user_id_last4 = COALESCE($6, buyer_user_id_last4)
     WHERE id = $1`,
    [existing.id, date, currentSource, gross, input.originalPaidAt, input.buyerLast4],
  );
  await stampRefundPaidAt(client, input.orderId, input.originalPaidAt);
}

async function moveRefundSource(
  client: PoolClient,
  tenantId: string,
  orderId: string,
  fromSource: RevenueSource,
  toSource: RevenueSource,
): Promise<void> {
  const refunds = await client.query<{ business_date: string; refund_fen: number }>(
    `SELECT business_date::text AS business_date, refund_fen
     FROM mod_merchant_reports.revenue_detail_line
     WHERE order_id = $1 AND entry_kind = 'refund' AND source = $2`,
    [orderId, fromSource],
  );
  for (const refund of refunds.rows) {
    await addRollup(client, tenantId, refund.business_date, fromSource, 0, -Number(refund.refund_fen));
    await addRollup(client, tenantId, refund.business_date, toSource, 0, Number(refund.refund_fen));
  }
  await client.query(
    `UPDATE mod_merchant_reports.revenue_detail_line SET source = $3 WHERE order_id = $1 AND entry_kind = 'refund' AND source = $2`,
    [orderId, fromSource, toSource],
  );
}

async function stampRefundPaidAt(client: PoolClient, orderId: string, originalPaidAt: string): Promise<void> {
  await client.query(
    `UPDATE mod_merchant_reports.revenue_detail_line
     SET original_paid_at = $2
     WHERE order_id = $1 AND entry_kind = 'refund' AND original_paid_at IS DISTINCT FROM $2::timestamptz`,
    [orderId, originalPaidAt],
  );
}

async function addRollup(
  client: PoolClient,
  tenantId: string,
  businessDate: string,
  source: RevenueSource,
  grossDelta: number,
  refundDelta: number,
): Promise<void> {
  if (grossDelta === 0 && refundDelta === 0) return;
  if (grossDelta < 0 || refundDelta < 0) {
    const updated = await client.query(
      `UPDATE mod_merchant_reports.daily_revenue_rollup
       SET gross_fen = gross_fen + $4::int, refund_fen = refund_fen + $5::int, net_fen = net_fen + $4::int - $5::int, updated_at = now()
       WHERE tenant_id = $1 AND business_date = $2::date AND source = $3`,
      [tenantId, businessDate, source, grossDelta, refundDelta],
    );
    if ((updated.rowCount ?? 0) !== 1) throw new Error('merchant revenue rollup is missing');
    return;
  }
  await client.query(
    `INSERT INTO mod_merchant_reports.daily_revenue_rollup
      (tenant_id, business_date, source, gross_fen, refund_fen, net_fen, updated_at)
     VALUES ($1, $2::date, $3, $4::int, $5::int, $4::int - $5::int, now())
     ON CONFLICT (tenant_id, business_date, source)
     DO UPDATE SET
       gross_fen = mod_merchant_reports.daily_revenue_rollup.gross_fen + EXCLUDED.gross_fen,
       refund_fen = mod_merchant_reports.daily_revenue_rollup.refund_fen + EXCLUDED.refund_fen,
       net_fen = mod_merchant_reports.daily_revenue_rollup.net_fen + EXCLUDED.net_fen,
       updated_at = now()`,
    [tenantId, businessDate, source, grossDelta, refundDelta],
  );
}

async function refreshAttendanceRollup(client: PoolClient, tenantId: string, day: string): Promise<void> {
  if (!(await relationExists(client, 'mod_merchant_reports.v_attendance_session'))) return;
  const totals = await client.query<{ sessions_count: number; checkins_count: number; missed_count: number }>(
    `SELECT count(*)::int AS sessions_count,
            COALESCE(SUM(checkins_count), 0)::int AS checkins_count,
            COALESCE(SUM(GREATEST(enrolled_count - checkins_count, 0)), 0)::int AS missed_count
     FROM mod_merchant_reports.v_attendance_session
     WHERE business_date = $1::date`,
    [day],
  );
  const row = totals.rows[0];
  await client.query(
    `INSERT INTO mod_merchant_reports.attendance_daily_rollup
      (tenant_id, business_date, sessions_count, checkins_count, missed_count)
     VALUES ($1, $2::date, $3, $4, $5)
     ON CONFLICT (tenant_id, business_date)
     DO UPDATE SET sessions_count = EXCLUDED.sessions_count, checkins_count = EXCLUDED.checkins_count, missed_count = EXCLUDED.missed_count`,
    [tenantId, day, Number(row?.sessions_count ?? 0), Number(row?.checkins_count ?? 0), Number(row?.missed_count ?? 0)],
  );
}

async function refreshLiabilitySnapshot(client: PoolClient, tenantId: string, asOf: string): Promise<void> {
  if (!(await relationExists(client, 'mod_merchant_reports.v_package_liability'))) return;
  const totals = await client.query<{ active: number; sessions: number; display_value: number }>(
    `SELECT count(*)::int AS active,
            COALESCE(SUM(session_balance), 0)::int AS sessions,
            COALESCE(SUM((price_fen / session_count) * session_balance), 0)::int AS display_value
     FROM mod_merchant_reports.v_package_liability`,
  );
  const row = totals.rows[0];
  await client.query(
    `INSERT INTO mod_merchant_reports.package_liability_snapshot
      (tenant_id, as_of_date, member_packages_active, sessions_outstanding, display_value_fen)
     VALUES ($1, $2::date, $3, $4, $5)
     ON CONFLICT (tenant_id, as_of_date)
     DO UPDATE SET member_packages_active = EXCLUDED.member_packages_active,
                   sessions_outstanding = EXCLUDED.sessions_outstanding,
                   display_value_fen = EXCLUDED.display_value_fen`,
    [tenantId, asOf, Number(row?.active ?? 0), Number(row?.sessions ?? 0), Number(row?.display_value ?? 0)],
  );
}

async function loadPayment(client: PoolClient, orderId: string): Promise<PaymentRow | null> {
  const rows = await client.query<PaymentRow>(
    `SELECT id, tenant_id, source, gross_fen, business_date::text AS business_date, original_paid_at
     FROM mod_merchant_reports.revenue_detail_line
     WHERE order_id = $1 AND entry_kind = 'payment'
     FOR UPDATE`,
    [orderId],
  );
  return rows.rows[0] ?? null;
}

async function loadOrder(client: PoolClient, orderId: string): Promise<OrderFacts | null> {
  const rows = await client.query<{
    payable_fen: number;
    paid_at: Date | null;
    payment_method: string | null;
    metadata_source: string | null;
  }>(
    `SELECT payable_fen, paid_at, payment_method, metadata->>'source' AS metadata_source
     FROM core_commerce."order" WHERE id = $1`,
    [orderId],
  );
  const row = rows.rows[0];
  if (!row) return null;
  return {
    payableFen: Number(row.payable_fen),
    paidAt: row.paid_at,
    paymentMethod: row.payment_method,
    metadataSource: row.metadata_source,
  };
}

async function linkTenant(client: PoolClient, orderId: string): Promise<string | null> {
  if (!(await relationExists(client, 'mod_front_desk.front_desk_order_link'))) return null;
  const rows = await client.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM mod_front_desk.front_desk_order_link WHERE order_id = $1`,
    [orderId],
  );
  return rows.rows[0]?.tenant_id ?? null;
}

async function frontDeskLinked(client: PoolClient, orderId: string): Promise<boolean> {
  return (await linkTenant(client, orderId)) !== null;
}

function tenantFromMetadata(metadata: { tenantId?: unknown }): string | null {
  const value = metadata.tenantId;
  if (typeof value !== 'string' || !z.uuid().safeParse(value).success) return null;
  return value;
}

async function setTenant(client: PoolClient, tenantId: string): Promise<void> {
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
}

export async function relationExists(client: PoolClient, name: string): Promise<boolean> {
  const rows = await client.query<{ name: string | null }>('SELECT to_regclass($1) AS name', [name]);
  return Boolean(rows.rows[0]?.name);
}

function shanghaiBounds(from: string, to: string): { start: Date; end: Date } {
  const endDay = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return {
    start: new Date(`${from}T00:00:00+08:00`),
    end: new Date(`${endDay}T00:00:00+08:00`),
  };
}
