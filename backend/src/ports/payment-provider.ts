export interface PaymentCreateInput {
  orderId: string;
  amountCents: number;
  subject: string;
  payeeMerchantId?: string;
  /** When the order stops being payable; the provider should refuse money after it. */
  expiresAt?: Date;
}

export interface PaymentRefundInput {
  outTradeNo: string;
  outRefundNo: string;
  providerTransactionId?: string;
  amountFen: number;
  orderAmountFen: number;
  payeeMerchantId?: string;
}

export interface PaymentRefundResult {
  providerRefundId: string;
  /** Absent means done. `pending`: the provider has accepted it but the money has not moved yet; ask again later. */
  status?: 'succeeded' | 'pending';
}

export interface PaymentQueryResult {
  paid: boolean;
  providerTransactionId?: string;
  amountFen?: number;
}

export interface PaymentNotificationInput {
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer;
  now: Date;
}

/** A provider callback whose signature, merchant and shape have been checked. Amounts are still to be compared. */
export type PaymentNotification =
  | { kind: 'capture'; outTradeNo: string; providerTransactionId: string; amountFen: number }
  | { kind: 'refund'; outTradeNo: string; outRefundNo: string; providerRefundId: string; amountFen: number; succeeded: boolean }
  | { kind: 'ignored' };

export class NotificationRejected extends Error {
  constructor(readonly reason: 'signature' | 'stale' | 'merchant' | 'malformed') {
    super(`payment notification rejected: ${reason}`);
    this.name = 'NotificationRejected';
  }
}

export interface PaymentProvider {
  /** Which callback route this provider's notifications arrive on. Absent: it takes none. */
  readonly channel?: 'wechatpay' | 'alipay';
  /** Throws `NotificationRejected`. */
  parseNotification?(input: PaymentNotificationInput): PaymentNotification;
  /**
   * True when sending the same `outRefundNo` again can never move money twice. Only then is a refund call whose outcome
   * was never learned (crash, lost response) sent again without a person.
   */
  readonly idempotentRefunds?: boolean;
  /** What the provider knows about one payment attempt; recovers payments whose callback never arrived. */
  queryPayment?(input: { outTradeNo: string }): Promise<PaymentQueryResult>;
  createPayment(input: PaymentCreateInput): Promise<{ providerRef: string; clientPayload?: Record<string, string> }>;
  refundPayment(input: PaymentRefundInput): Promise<PaymentRefundResult>;
  lookupRefund?(input: { outTradeNo: string; outRefundNo: string }): Promise<{ providerRefundId: string } | null>;
}
