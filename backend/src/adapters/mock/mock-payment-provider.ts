import type { PaymentCreateInput, PaymentProvider, PaymentQueryResult, PaymentRefundInput } from '../../ports/payment-provider';
import { isRecord, joinUrl, postJson } from '../http';

export type MockPayChannel = 'wechatpay' | 'alipay';

export function paymentNotifyUrl(base: string): string {
  return `${base.replace(/\/$/, '')}/v1/commerce/webhooks/mock`;
}

export class MockPaymentProvider implements PaymentProvider {
  lastPayeeMerchantId: string | null = null;
  private readonly refundIds = new Map<string, string>();

  constructor(
    private readonly baseUrl: string,
    private readonly payChannel: MockPayChannel,
    private readonly notifyBaseUrl: string,
  ) {}

  async createPayment(input: PaymentCreateInput): Promise<{ providerRef: string }> {
    this.lastPayeeMerchantId = input.payeeMerchantId ?? null;
    const body = await postJson(joinUrl(this.baseUrl, `/pay/${this.payChannel}/orders`), {
      outTradeNo: input.orderId,
      amountFen: input.amountCents,
      description: input.subject,
      notifyUrl: paymentNotifyUrl(this.notifyBaseUrl),
    });
    if (!isRecord(body) || typeof body.prepayId !== 'string' || body.prepayId.length === 0) {
      throw new Error('Payment mock returned no prepayId');
    }
    return { providerRef: body.prepayId };
  }

  async queryPayment(input: { outTradeNo: string }): Promise<PaymentQueryResult> {
    const response = await fetch(joinUrl(this.baseUrl, '/pay/orders'));
    if (!response.ok) throw new Error(`Payment mock statement ${response.status}`);
    const body = (await response.json()) as {
      orders?: { prepayId?: string; outTradeNo?: string; amountFen?: number; status?: string }[];
    };
    const order = (body.orders ?? []).find((item) => item.outTradeNo === input.outTradeNo);
    if (!order?.prepayId || order.status === 'pending' || order.status === 'cancelled') return { paid: false };
    return { paid: true, providerTransactionId: order.prepayId, amountFen: order.amountFen };
  }

  async refundPayment(input: PaymentRefundInput): Promise<{ providerRefundId: string }> {
    const known = this.refundIds.get(input.outRefundNo);
    if (known) return { providerRefundId: known };
    const body = await postJson(joinUrl(this.baseUrl, `/pay/${this.payChannel}/refunds`), {
      outTradeNo: input.outTradeNo,
      amountFen: input.amountFen,
    });
    const providerRefundId = providerRefundIdFrom(body, input.outRefundNo);
    this.refundIds.set(input.outRefundNo, providerRefundId);
    return { providerRefundId };
  }

  async lookupRefund(input: { outTradeNo: string; outRefundNo: string }): Promise<{ providerRefundId: string } | null> {
    const providerRefundId = this.refundIds.get(input.outRefundNo);
    return providerRefundId ? { providerRefundId } : null;
  }
}

function providerRefundIdFrom(body: unknown, outRefundNo: string): string {
  if (isRecord(body) && typeof body.refundId === 'string' && body.refundId.length > 0) return body.refundId;
  return outRefundNo;
}
