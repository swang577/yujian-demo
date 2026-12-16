import { hmacSha256Hex, safeEqualText } from '../kernel/security/hash';

export const MAX_PAYMENT_WINDOW_SECONDS = 900;
export const PLATFORM_MERCHANT_ID = '1900009191';
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export const ORDER_STATUSES = ['pending_payment', 'paid', 'fulfilled', 'cancelled', 'refunded', 'partially_refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface DisplayStatus {
  key: string;
  zh: string;
  en: string;
}

export const PLATFORM_DISPLAY: Record<OrderStatus, DisplayStatus> = {
  pending_payment: { key: 'order.pending_payment', zh: '待支付', en: 'Pending payment' },
  paid: { key: 'order.paid', zh: '已支付', en: 'Paid' },
  fulfilled: { key: 'order.fulfilled', zh: '已完成', en: 'Fulfilled' },
  cancelled: { key: 'order.cancelled', zh: '已取消', en: 'Cancelled' },
  refunded: { key: 'order.refunded', zh: '已退款', en: 'Refunded' },
  partially_refunded: { key: 'order.partially_refunded', zh: '部分退款', en: 'Partially refunded' },
};

export interface PricedWindowLine {
  holdTtlSeconds?: number;
}

export function paymentWindowSeconds(lines: readonly PricedWindowLine[]): number {
  let shortest = MAX_PAYMENT_WINDOW_SECONDS;
  for (const line of lines) {
    const ttl = line.holdTtlSeconds ?? MAX_PAYMENT_WINDOW_SECONDS;
    if (ttl < shortest) shortest = ttl;
  }
  return Math.min(MAX_PAYMENT_WINDOW_SECONDS, shortest);
}

export function orderTotals(lines: readonly { unitPriceFen: number; quantity: number }[]): {
  subtotalFen: number;
  discountFen: number;
  totalFen: number;
  payableFen: number;
} {
  const subtotalFen = lines.reduce((sum, line) => sum + line.unitPriceFen * line.quantity, 0);
  const discountFen = 0;
  const totalFen = subtotalFen - discountFen;
  return { subtotalFen, discountFen, totalFen, payableFen: totalFen };
}

export function orderDisplayStatus(status: OrderStatus, lineDisplay: DisplayStatus | undefined): DisplayStatus {
  if (status === 'paid' && lineDisplay) return lineDisplay;
  return PLATFORM_DISPLAY[status];
}

export interface RefundSlice {
  lineId: string;
  amountFen: number;
}

export function allocateRefund(lines: readonly { lineId: string; remainingFen: number }[], amountFen: number): RefundSlice[] | null {
  if (!Number.isInteger(amountFen) || amountFen < 1) return null;
  const total = lines.reduce((sum, line) => sum + Math.max(0, line.remainingFen), 0);
  if (amountFen > total) return null;
  const slices: RefundSlice[] = [];
  let left = amountFen;
  for (const line of lines) {
    if (left === 0) break;
    const take = Math.min(Math.max(0, line.remainingFen), left);
    if (take < 1) continue;
    slices.push({ lineId: line.lineId, amountFen: take });
    left -= take;
  }
  if (left !== 0) return null;
  return slices;
}

export interface StatementEntry {
  providerTransactionId: string;
  entryType: 'capture' | 'refund';
  amountFen: number;
  outTradeNo?: string;
  createdAt?: string;
}

export function statementForDay(statement: readonly StatementEntry[], businessDate: string): StatementEntry[] {
  return statement.filter((entry) => {
    if (!entry.createdAt) return false;
    const parsed = new Date(entry.createdAt);
    if (Number.isNaN(parsed.getTime())) return false;
    return shanghaiDate(parsed) === businessDate;
  });
}

export function reconciliationDiff(ledger: readonly StatementEntry[], statement: readonly StatementEntry[]): StatementEntry[] {
  const keyOf = (entry: StatementEntry) =>
    entry.entryType === 'capture' && entry.outTradeNo ? `capture:${entry.outTradeNo}` : `${entry.entryType}:${entry.providerTransactionId}`;
  const amounts = new Map(statement.map((entry) => [keyOf(entry), entry]));
  const seen = new Set<string>();
  const diff: StatementEntry[] = [];
  for (const entry of ledger) {
    const key = keyOf(entry);
    seen.add(key);
    const match = amounts.get(key);
    if (!match || match.amountFen !== entry.amountFen) diff.push(entry);
  }
  for (const entry of statement) {
    if (!seen.has(keyOf(entry))) diff.push(entry);
  }
  return diff;
}

export function discrepancyCount(ledger: readonly StatementEntry[], statement: readonly StatementEntry[]): number {
  return reconciliationDiff(ledger, statement).length;
}

export function paymentsLiveDenied(input: {
  configured: 'mock' | 'wechatpay' | 'alipay';
  requested: 'mock' | 'wechatpay' | 'alipay';
  live: boolean;
}): boolean {
  if (input.live) return false;
  return input.configured !== 'mock' || input.requested !== 'mock';
}

export function mockSignatureMatches(secret: string, rawBody: Buffer, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = hmacSha256Hex(secret, rawBody.toString('utf8'));
  return safeEqualText(expected, signature.trim().toLowerCase());
}

export function shanghaiDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { at: string; id: string } | null {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    const split = text.lastIndexOf('|');
    if (split <= 0) return null;
    const at = text.slice(0, split);
    const id = text.slice(split + 1);
    if (Number.isNaN(Date.parse(at))) return null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    return { at, id };
  } catch {
    return null;
  }
}

const SAFE_REFUND_ERRORS = [
  /^(Provider request|Request) failed with status \d{3}$/,
  /^Payment mock (statement \d{3}|returned no prepayId)$/,
  /^(WeChat Pay|Alipay) rejected the (refund|query|order)$/,
  /^WeChat Pay refund (CLOSED|ABNORMAL|is missing the original amount)$/,
  /^the provider reports the refund did not go through$/,
  /^fetch failed$/,
];

/**
 * What an admin may read about a failed refund attempt: only messages this code wrote itself. Anything else may quote a
 * provider body or a database row, so it stays in the database.
 */
export function publicRefundError(stored: string | null): string | null {
  if (stored === null) return null;
  return SAFE_REFUND_ERRORS.some((pattern) => pattern.test(stored)) ? stored : 'refund attempt failed';
}
