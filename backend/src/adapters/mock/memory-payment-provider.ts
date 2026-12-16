import type { PaymentCreateInput, PaymentProvider, PaymentQueryResult, PaymentRefundInput, PaymentRefundResult } from '../../ports/payment-provider';

export class MemoryPaymentProvider implements PaymentProvider {
  readonly calls: PaymentCreateInput[] = [];
  readonly refunds: PaymentRefundInput[] = [];
  failNextCreate = false;
  failRefundsRemaining = 0;
  /** The provider accepts the next N refunds but has not completed them yet. */
  pendingRefundsRemaining = 0;
  /** Payments the provider holds as paid, by `outTradeNo`: a test sets one to stand for a lost callback. */
  readonly paid = new Map<string, { providerTransactionId: string; amountFen: number }>();
  readonly idempotentRefunds = true;
  private readonly settled = new Map<string, string>();

  async createPayment(input: PaymentCreateInput): Promise<{ providerRef: string; clientPayload: Record<string, string> }> {
    if (this.failNextCreate) {
      this.failNextCreate = false;
      throw new Error('provider create failed');
    }
    this.calls.push(input);
    const prepayId = `prepay-${input.orderId}`;
    return {
      providerRef: prepayId,
      clientPayload: { prepayId, mchId: input.payeeMerchantId ?? '' },
    };
  }

  async queryPayment(input: { outTradeNo: string }): Promise<PaymentQueryResult> {
    const found = this.paid.get(input.outTradeNo);
    return found ? { paid: true, ...found } : { paid: false };
  }

  async refundPayment(input: PaymentRefundInput): Promise<PaymentRefundResult> {
    if (this.failRefundsRemaining > 0) {
      this.failRefundsRemaining -= 1;
      throw new Error('provider refund failed');
    }
    const providerRefundId = `rfd_${input.outRefundNo}`;
    // As the real providers: one refund per `outRefundNo`, however often it is asked for.
    if (this.settled.has(input.outRefundNo)) return { providerRefundId };
    if (this.pendingRefundsRemaining > 0) {
      this.pendingRefundsRemaining -= 1;
      return { providerRefundId, status: 'pending' };
    }
    this.settled.set(input.outRefundNo, providerRefundId);
    this.refunds.push(input);
    return { providerRefundId };
  }

  async lookupRefund(input: { outTradeNo: string; outRefundNo: string }): Promise<{ providerRefundId: string } | null> {
    const providerRefundId = this.settled.get(input.outRefundNo);
    return providerRefundId ? { providerRefundId } : null;
  }

  forgetRefund(outRefundNo: string): void {
    this.settled.delete(outRefundNo);
  }

  clear(): void {
    this.calls.length = 0;
    this.refunds.length = 0;
    this.failNextCreate = false;
    this.failRefundsRemaining = 0;
    this.pendingRefundsRemaining = 0;
    this.paid.clear();
    this.settled.clear();
  }
}
