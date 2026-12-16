import type { Locale } from '@/lib/i18n';
import { isUuid } from '@/lib/uuid';
import type { CourtGrid, CourtSlot, Order } from './types';

export const CHECKIN_BEFORE_MS = 30 * 60 * 1000;

/** Server money is integer fen; this only formats it. */
export function yuan(fen: number): string {
  const sign = fen < 0 ? '−' : '';
  const abs = Math.abs(Math.trunc(fen));
  const cents = abs % 100;
  const whole = ((abs - cents) / 100).toLocaleString('en-US');
  return `${sign}¥${whole}${cents ? `.${String(cents).padStart(2, '0')}` : ''}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The demo's date chip: "今天" or the weekday, plus month/day. */
export function dayLabel(date: string, today: string, locale: Locale): { name: string; md: string } {
  const d = new Date(`${date}T00:00:00Z`);
  const name =
    date === today
      ? locale === 'zh-CN' ? '今天' : 'Today'
      : new Intl.DateTimeFormat(locale === 'zh-CN' ? 'zh-CN' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(d);
  return { name, md: `${d.getUTCMonth() + 1}/${d.getUTCDate()}` };
}

export type Picked = { courtId: string; courtName: string; slot: CourtSlot };

/**
 * The backend only holds one contiguous run on one court. Tapping next to the run extends it,
 * tapping an end removes it, anything else starts a new run.
 */
export function toggleSlot(selected: readonly Picked[], tapped: Picked): Picked[] {
  const at = selected.findIndex((p) => p.slot.id === tapped.slot.id);
  if (at >= 0) {
    if (at === 0) return selected.slice(1);
    if (at === selected.length - 1) return selected.slice(0, -1);
    return [tapped];
  }
  const first = selected[0];
  const last = selected[selected.length - 1];
  if (first && last && first.courtId === tapped.courtId) {
    if (Date.parse(last.slot.endAt) === Date.parse(tapped.slot.startAt)) return [...selected, tapped];
    if (Date.parse(tapped.slot.endAt) === Date.parse(first.slot.startAt)) return [tapped, ...selected];
  }
  return [tapped];
}

export function totalFen(selected: readonly Picked[]): number {
  return selected.reduce((sum, p) => sum + (p.slot.priceFen ?? 0), 0);
}

export function rowStarts(grid: CourtGrid): string[] {
  return [...new Set(grid.resources.flatMap((r) => r.slots.map((s) => s.displayLocal.start)))].sort();
}

export function freeEvening(grid: CourtGrid, now: number): { count: number; fromFen: number | null } {
  const free = grid.resources
    .flatMap((r) => r.slots)
    .filter((s) => s.status === 'free' && s.priceFen !== null && s.displayLocal.start >= '18:00' && Date.parse(s.startAt) > now);
  return { count: free.length, fromFen: free.length ? Math.min(...free.map((s) => s.priceFen!)) : null };
}

/** Slots this buyer already holds or has booked, keyed by slot id. */
export function mySlots(orders: readonly Order[]): Record<string, { orderId: string; paid: boolean }> {
  const out: Record<string, { orderId: string; paid: boolean }> = {};
  for (const order of orders) {
    if (!['pending_payment', 'paid', 'fulfilled'].includes(order.status)) continue;
    for (const line of order.lines) {
      const ids = line.lineType === 'court_booking' ? line.metadata.slotIds : null;
      if (!Array.isArray(ids)) continue;
      for (const id of ids) if (isUuid(id)) out[id] = { orderId: order.id, paid: order.status !== 'pending_payment' };
    }
  }
  return out;
}

export function courtBookingId(order: Order): string | null {
  const line = order.lines.find((l) => l.lineType === 'court_booking');
  return line && isUuid(line.refId) ? line.refId : null;
}

export type OrderKind = 'court' | 'lesson' | 'package' | 'event' | 'other';

/** The line types the backend's order flow knows. */
export function orderKind(order: Pick<Order, 'lines'>): OrderKind {
  const type = order.lines[0]?.lineType;
  return type === 'court_booking' ? 'court' : type === 'lesson' ? 'lesson' : type === 'package_purchase' ? 'package' : type === 'event_entry' ? 'event' : 'other';
}

/** A lesson line's refId is the booking that appears once the order is paid. */
export function lessonBookingId(order: Order): string | null {
  const line = order.lines.find((l) => l.lineType === 'lesson');
  return line && isUuid(line.refId) ? line.refId : null;
}

export function lineMeta(order: Order, key: string): string | null {
  const value = order.lines[0]?.metadata[key];
  return isUuid(value) ? value : null;
}

/** Where the thing an order paid for is followed, when it has its own screen. */
export function followUp(order: Pick<Order, 'lines'>): { href: string; key: 'store.orders' | 'store.str.title' | 'bx.pool.mine' } | null {
  const line = order.lines[0];
  if (line?.lineType.startsWith('shop_')) return { href: '/mall/orders', key: 'store.orders' };
  if (line?.lineType === 'stringing') return { href: isUuid(line.refId) ? `/stringing/${line.refId}` : '/stringing', key: 'store.str.title' };
  if (line?.lineType === 'court_share' || line?.lineType === 'court_transfer') return { href: '/court/share#mine', key: 'bx.pool.mine' };
  return null;
}

export type OrderTab = 'all' | 'use' | 'run' | 'done';

export function orderTab(order: Order): Exclude<OrderTab, 'all'> | null {
  if (order.status === 'paid') return 'use';
  if (order.status === 'pending_payment' || order.status === 'partially_refunded') return 'run';
  if (order.status === 'fulfilled') return 'done';
  return null;
}

/** Demo badge tone: green done, amber waiting for the buyer, blue otherwise, grey closed. */
export function orderTone(status: Order['status']): 'ok' | 'wn' | 'i' | 'off' {
  if (status === 'fulfilled') return 'ok';
  if (status === 'pending_payment') return 'wn';
  if (status === 'paid') return 'i';
  return 'off';
}

export function isPaidStatus(status: Order['status']): boolean {
  return status === 'paid' || status === 'fulfilled';
}

/** Member reschedule is offered only while the server's free-cancel time of this booking is open. */
export function canReschedule(booking: { status: string; freeCancelUntil?: string; transferred?: boolean }, now: number): boolean {
  return booking.status === 'confirmed' && !booking.transferred && Boolean(booking.freeCancelUntil) && now < Date.parse(booking.freeCancelUntil!);
}

export function pendingRefundFen(order: Pick<Order, 'lines'>): number {
  return order.lines.reduce((sum, l) => sum + (l.refundPendingFen ?? 0), 0);
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
