import { addDays, isRealDate } from '@/lib/shanghai';

export type RevenueRow = { date: string; source: 'platform' | 'front_desk' | string; grossFen: number; refundFen: number; netFen: number };
export type AttendanceRow = { date: string; sessionsCount: number; enrolledCount: number; checkinsCount: number; missedCount: number };
export type Liability = { asOf: string; memberPackagesActive: number; sessionsOutstanding: number; displayValueFen: number };
export type Heatmap = { resources: Array<{ resourceId: string; hours: Array<{ hour: number; bookedHours: number; availableHours: number; ratio: number | null }> }> };

/** The backend accepts at most 366 days. Bad or missing input falls back to the last 30 days. */
export function reportRange(from: string | undefined, to: string | undefined, today: string): { from: string; to: string; clamped: boolean } {
  const fallback = { from: addDays(today, -29), to: today };
  if (!from && !to) return { ...fallback, clamped: false };
  if (!from || !to || !isRealDate(from) || !isRealDate(to) || from > to || addDays(from, 365) < to) return { ...fallback, clamped: true };
  return { from, to, clamped: false };
}

export type Prepaid = { cashReceivedFen: number; cardTopUpFen: number; cardRedeemedFen: number; cardAdjustmentFen: number; packageSessionsRedeemed: number };

export const revenueTotals = (rows: RevenueRow[]) =>
  rows.reduce((t, r) => ({ gross: t.gross + r.grossFen, refund: t.refund + r.refundFen, net: t.net + r.netFen }), { gross: 0, refund: 0, net: 0 });

/** Only hours in which some resource was open. Each cell is booked over available, null when closed. */
export function heatRows(map: Heatmap) {
  const hours = [...new Set(map.resources.flatMap((r) => r.hours.filter((h) => h.availableHours > 0 || h.bookedHours > 0).map((h) => h.hour)))].sort((a, b) => a - b);
  const rows = map.resources
    .map((r) => ({ id: r.resourceId, cells: hours.map((h) => r.hours.find((x) => x.hour === h)?.ratio ?? null) }))
    .filter((r) => r.cells.some((c) => c !== null));
  return { hours, rows };
}
