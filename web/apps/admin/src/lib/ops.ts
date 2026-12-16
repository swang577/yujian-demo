/** Read shapes and labels for refunds, shop, feedback, pilot dashboard and stringing (backend `*.dto.ts`). */
import type { Locale } from '@aiyundong/ui';
import { shanghaiDate } from './format';
import { oneOf } from './views';

type Labels = Record<string, { 'zh-CN': string; en: string; tone: string }>;
const l = (zh: string, en: string, tone = '') => ({ 'zh-CN': zh, en, tone });

export function labelOf(map: Labels, key: string, locale: Locale): { text: string; tone: string } {
  const hit = map[key];
  return hit ? { text: hit[locale], tone: hit.tone } : { text: key, tone: '' };
}

export type AdminRefund = {
  id: string;
  orderId: string;
  orderNo: string;
  amountFen: number;
  status: 'pending' | 'succeeded' | 'failed';
  source: string;
  reasonCode: string;
  lineTypes: string[];
  attempts: number;
  alerted: boolean;
  lastError: string | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  acceptedAt?: string | null;
};
export const REFUND_FILTERS = ['pending', 'failed', 'succeeded', 'all'] as const;
export const REFUND_STATUS: Labels = {
  pending: l('处理中，未到账', 'Pending, not with the buyer', 'a'),
  succeeded: l('已到账', 'Settled', 'g'),
  failed: l('失败', 'Failed', 'r'),
};

export type ShopLocation = { id: string; kind: 'warehouse' | 'pickup'; name: string; province: string; city: string; district: string; addressLine: string; active: boolean };
export type AdminListing = { id: string; variantId: string; productId: string; priceFen: number; status: string };
export type PublicListing = { id: string; variantId: string; nameZh: string; nameEn: string; sizeLabel: string | null; sku: string };
export type StockRow = { locationId: string; variantId: string; onHand: number; reserved: number };
export type Movement = { id: string; locationId: string; variantId: string; kind: string; onHandDelta: number; reservedDelta: number; note: string | null; createdAt: string };
export type ShopOrder = {
  id: string;
  orderId: string;
  orderNo: string;
  kind: 'sale' | 'exchange';
  method: 'shipping' | 'pickup';
  status: string;
  goodsFen: number;
  shippingFeeFen: number;
  carrier: string | null;
  trackingNo: string | null;
  items: Array<{ id: string; title: string; subtitle: string; quantity: number; unitPriceFen: number }>;
  createdAt: string;
  buyerUserId: string;
  address: { recipientName: string; phone: string; province: string; city: string; district: string; detail: string; postalCode?: string } | null;
};
export type ShopReturn = {
  id: string;
  shopOrderId: string;
  kind: 'return' | 'exchange';
  status: string;
  reason: string;
  rejectReason: string | null;
  refundFen: number;
  platformFault: boolean;
  replacementShopOrderId: string | null;
  shippingRefundFen: number;
  items: Array<{ itemId: string; quantity: number }>;
  createdAt: string;
};
export type ShippingPolicy = { shippingFeeFen: number; freeShippingThresholdFen: number };

export const ORDER_STATUS: Labels = {
  awaiting_payment: l('待支付', 'Awaiting payment'),
  paid: l('已支付，待拣货', 'Paid, to pick', 'a'),
  picking: l('拣货中', 'Picking', 'a'),
  shipped: l('已发货', 'Shipped', 'm'),
  delivered: l('已送达', 'Delivered', 'g'),
  ready_for_pickup: l('待自提', 'Ready for pickup', 'm'),
  collected: l('已自提', 'Collected', 'g'),
  cancelling: l('取消中（退款未完成）', 'Cancelling (refund unfinished)', 'r'),
  cancelled: l('已取消', 'Cancelled'),
};
export const RETURN_STATUS: Labels = {
  requested: l('待收货', 'Awaiting goods', 'a'),
  received: l('待验货', 'To inspect', 'a'),
  refunding: l('退款处理中', 'Refund pending', 'a'),
  refunded: l('已退款', 'Refunded', 'g'),
  exchanged: l('已换货', 'Exchanged', 'g'),
  rejected: l('已驳回', 'Rejected', 'r'),
  cancelled: l('已取消', 'Cancelled'),
};
export const LISTING_STATUS: Labels = { draft: l('草稿', 'Draft'), published: l('在售', 'Published', 'g'), unpublished: l('已下架', 'Unpublished', 'r') };

export type OrderStep = 'shopPick' | 'shopShip' | 'shopReady' | 'shopCollect' | 'shopDeliver' | 'shopCancel';

/** Which actions the backend will take for an order in this state (shop.policy.ts). */
export function orderSteps(status: string, method: 'shipping' | 'pickup'): OrderStep[] {
  const steps: Record<string, OrderStep[]> = {
    awaiting_payment: ['shopCancel'],
    paid: ['shopPick', 'shopCancel'],
    picking: [method === 'pickup' ? 'shopReady' : 'shopShip', 'shopCancel'],
    ready_for_pickup: ['shopCollect', 'shopCancel'],
    shipped: ['shopDeliver'],
    cancelling: ['shopCancel'],
  };
  return steps[status] ?? [];
}

export type Feedback = { id: string; userId: string | null; category: string; message: string; appVersion: string | null; platform: string | null; status: string; createdAt: string };
export const FEEDBACK_FILTERS = ['new', 'in_progress', 'resolved', 'closed', 'all'] as const;
export const FEEDBACK_STATUS: Labels = {
  new: l('新反馈', 'New', 'a'),
  in_progress: l('处理中', 'In progress', 'm'),
  resolved: l('已解决', 'Resolved', 'g'),
  closed: l('已关闭', 'Closed'),
};
export const FEEDBACK_CATEGORY: Labels = { bug: l('故障', 'Bug', 'r'), suggestion: l('建议', 'Suggestion'), complaint: l('投诉', 'Complaint', 'a'), other: l('其他', 'Other') };

export const METRICS = [
  ['appBookings', '线上预订', 'App bookings'],
  ['deskBookings', '前台预订', 'Desk bookings'],
  ['classEnrollments', '课程报名', 'Class sign-ups'],
  ['checkIns', '签到', 'Check-ins'],
  ['cancellations', '取消', 'Cancellations'],
  ['noShows', '爽约', 'No-shows'],
  ['activeUsers', '活跃账号', 'Active accounts'],
] as const;
export type Counts = Record<(typeof METRICS)[number][0], number>;
export type Series = { days: Array<Counts & { date: string }>; totals: Counts };
export type PilotDashboard = Series & { from: string; to: string; venues: Array<Series & { tenantId: string; name: string }> };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Defaults to the last 7 Shanghai days; the backend refuses more than 92. */
export function pilotRange(params: { from?: string; to?: string }, now = new Date()): { from: string; to: string } {
  const to = params.to && DATE.test(params.to) ? params.to : shanghaiDate(now);
  const from = params.from && DATE.test(params.from) ? params.from : shanghaiDate(new Date(now.getTime() - 6 * 86_400_000));
  return { from, to };
}

export type StringingVenue = { locationId: string; tenantId: string; locationName: string; enabled: boolean; suspended: boolean; labourFeeFen: number; turnaroundHours: number };
export type StringingOrder = { id: string; tenantId: string; locationName: string; status: string; racketDescription: string; stringName: string; tensionLbs: number; totalFen: number; refundPendingFen: number; refundedFen: number; createdAt?: string };
export const STRINGING_STATUS: Labels = {
  awaiting_payment: l('待支付', 'Awaiting payment'),
  paid: l('已支付', 'Paid', 'a'),
  received: l('已收拍', 'Racket received', 'a'),
  stringing: l('穿线中', 'Stringing', 'm'),
  ready: l('待取拍', 'Ready', 'm'),
  collected: l('已取拍', 'Collected', 'g'),
  abandoned: l('无人认领', 'Abandoned', 'r'),
  cancelling: l('取消中', 'Cancelling', 'r'),
  cancelled: l('已取消', 'Cancelled'),
};
/** The backend refuses a cancel once the order is finished. */
export const stringingCancellable = (status: string) => !['collected', 'cancelled', 'abandoned'].includes(status);

export const filterOf = <T extends string>(value: unknown, allowed: readonly T[]): T => oneOf(value, allowed, allowed[0]!);
/** Query string from the set values only. */
export function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') q.set(key, String(value));
  return q.toString();
}
