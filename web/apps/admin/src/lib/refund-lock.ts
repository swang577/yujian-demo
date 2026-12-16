/**
 * The backend honours `Idempotency-Key` on refunds (a UUID, per admin), and the confirm dialog sends one and
 * keeps it for its retries. The key is lost when the dialog closes, so a new attempt after an unknown outcome
 * would still be a second refund: a marker is written BEFORE a refund is sent and removed only when the
 * backend confirms the requested amount; until then no other refund can be sent from this browser.
 */
export type RefundLock = {
  orderId: string;
  /** Requested amount. */
  amountFen: number;
  /** Set when the backend answered but did not confirm the requested amount; null if it named none. */
  returnedFen?: number | null;
};

const KEY = 'ayd.admin.refund-lock';
/** Used when storage is unavailable. */
let fallback: RefundLock | null = null;

export function readRefundLock(): RefundLock | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return fallback;
    const lock = JSON.parse(raw) as RefundLock;
    return typeof lock?.orderId === 'string' && typeof lock.amountFen === 'number' ? lock : fallback;
  } catch {
    return fallback;
  }
}

export function writeRefundLock(lock: RefundLock): void {
  fallback = lock;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(lock));
  } catch {
    // The in-memory copy still locks this tab.
  }
}

export function clearRefundLock(): void {
  fallback = null;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}
