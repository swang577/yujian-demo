import { createSign, createVerify } from 'node:crypto';
import type { Env } from '../../core/config/env';
import type {
  PaymentCreateInput,
  PaymentNotification,
  PaymentNotificationInput,
  PaymentProvider,
  PaymentQueryResult,
  PaymentRefundInput,
} from '../../ports/payment-provider';
import { parseAlipayNotification } from './alipay-notify';
import { NotImplementedError } from '../../ports/not-implemented.error';
import { normalizePem } from './pem';
import { assertLivePayment, type PaymentsLive } from './payments';
import { filled, postSigned } from './request';
import { percentEncode } from './sign';

const GATEWAY = 'https://openapi.alipay.com/gateway.do';

type AlipayEnv = Pick<Env, 'ALIPAY_APP_ID' | 'ALIPAY_PRIVATE_KEY' | 'ALIPAY_PUBLIC_KEY' | 'PAYMENT_NOTIFY_BASE_URL'> &
  Partial<Pick<Env, 'ALIPAY_SELLER_ID'>>;

export class AlipayProvider implements PaymentProvider {
  // `out_request_no` makes a repeated refund the same refund.
  readonly idempotentRefunds = true;
  readonly channel = 'alipay' as const;

  constructor(
    private readonly env: AlipayEnv,
    private readonly live: PaymentsLive,
  ) {}

  async createPayment(input: PaymentCreateInput): Promise<{ providerRef: string; clientPayload?: Record<string, string> }> {
    await assertLivePayment(this.live, this.ready(), 'Alipay');
    // App pay is not a server call: the app's Alipay SDK sends this signed string itself.
    const order = this.signedQuery('alipay.trade.app.pay', {
      out_trade_no: input.orderId,
      total_amount: yuan(input.amountCents),
      subject: input.subject,
      product_code: 'QUICK_MSECURITY_PAY',
      ...(input.expiresAt ? { time_expire: shanghaiTimestamp(input.expiresAt) } : {}),
    });
    return { providerRef: input.orderId, clientPayload: { orderString: order } };
  }

  /** Callbacks do not depend on `payments.live`: money that has moved is recorded either way. */
  parseNotification(input: PaymentNotificationInput): PaymentNotification {
    const sellerId = this.env.ALIPAY_SELLER_ID ?? '';
    if (!this.ready() || !filled(sellerId)) throw new NotImplementedError('Alipay callback');
    return parseAlipayNotification({ appId: this.env.ALIPAY_APP_ID, sellerId, alipayPublicKey: this.env.ALIPAY_PUBLIC_KEY }, input);
  }

  // Refunding and asking work with `payments.live` off: the switch stops new charges, not money already taken.
  async refundPayment(input: PaymentRefundInput): Promise<{ providerRefundId: string }> {
    this.assertConfigured();
    const raw = await this.call('alipay.trade.refund', {
      out_trade_no: input.outTradeNo,
      out_request_no: input.outRefundNo,
      refund_amount: yuan(input.amountFen),
      ...(input.providerTransactionId ? { trade_no: input.providerTransactionId } : {}),
    });
    // Alipay answers with the trade's own number, the same for the payment and every part refunded from it.
    const tradeNo = refundedTradeNo(raw, this.env.ALIPAY_PUBLIC_KEY);
    return { providerRefundId: `${tradeNo}:${input.outRefundNo}` };
  }

  async queryPayment(input: { outTradeNo: string }): Promise<PaymentQueryResult> {
    this.assertConfigured();
    const raw = await this.call('alipay.trade.query', { out_trade_no: input.outTradeNo });
    const body = rawResponse(raw, 'alipay_trade_query_response');
    if (!body || !verify(body.json, raw, this.env.ALIPAY_PUBLIC_KEY)) throw new Error('Alipay rejected the query');
    const { code, trade_status: state, trade_no: transaction, total_amount: total } = body.record;
    // 40004 is "no such trade": the buyer never got as far as paying.
    if (code === '40004') return { paid: false };
    if (code !== '10000') throw new Error('Alipay rejected the query');
    if ((state !== 'TRADE_SUCCESS' && state !== 'TRADE_FINISHED') || typeof transaction !== 'string') return { paid: false };
    return { paid: true, providerTransactionId: transaction, amountFen: Math.round(Number(total) * 100) };
  }

  private assertConfigured(): void {
    if (!this.ready()) throw new NotImplementedError('Alipay');
  }

  private ready(): boolean {
    return [this.env.ALIPAY_APP_ID, this.env.ALIPAY_PRIVATE_KEY, this.env.ALIPAY_PUBLIC_KEY].every(filled);
  }

  private call(method: string, biz: Record<string, string>): Promise<string> {
    return postSigned(GATEWAY, this.signedQuery(method, biz), { 'content-type': 'application/x-www-form-urlencoded' });
  }

  private signedQuery(method: string, biz: Record<string, string>): string {
    const params: Record<string, string> = {
      app_id: this.env.ALIPAY_APP_ID,
      method,
      format: 'JSON',
      charset: 'utf-8',
      sign_type: 'RSA2',
      timestamp: shanghaiTimestamp(),
      version: '1.0',
      notify_url: `${this.env.PAYMENT_NOTIFY_BASE_URL.replace(/\/$/, '')}/v1/commerce/webhooks/alipay`,
      biz_content: JSON.stringify(biz),
    };
    params.sign = rsaSign(params, this.env.ALIPAY_PRIVATE_KEY);
    return Object.keys(params)
      .sort()
      .map((key) => `${percentEncode(key)}=${percentEncode(params[key] ?? '')}`)
      .join('&');
  }
}

function yuan(cents: number): string {
  return (cents / 100).toFixed(2);
}

function rsaSign(params: Record<string, string>, privateKey: string): string {
  const content = Object.keys(params)
    .filter((key) => key !== 'sign' && (params[key]?.length ?? 0) > 0)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  const signer = createSign('RSA-SHA256');
  signer.update(content);
  signer.end();
  return signer.sign(normalizePem(privateKey, 'PRIVATE KEY'), 'base64');
}

function shanghaiTimestamp(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${read('year')}-${read('month')}-${read('day')} ${read('hour')}:${read('minute')}:${read('second')}`;
}

function refundedTradeNo(raw: string, publicKey: string): string {
  const body = rawResponse(raw, 'alipay_trade_refund_response');
  if (!body || !verify(body.json, raw, publicKey)) throw new Error('Alipay rejected the refund');
  if (body.record.code !== '10000' && body.record.code !== 10000) throw new Error('Alipay rejected the refund');
  const tradeNo = body.record.trade_no;
  if (typeof tradeNo !== 'string' || tradeNo.length === 0) throw new Error('Alipay rejected the refund');
  return tradeNo;
}

function rawResponse(raw: string, node: string): { json: string; record: Record<string, unknown> } | null {
  const key = `"${node}"`;
  const start = raw.indexOf(key);
  if (start < 0) return null;
  const brace = raw.indexOf('{', start + key.length);
  if (brace < 0) return null;
  let depth = 0;
  for (let index = brace; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;
    if (depth === 0) {
      const json = raw.slice(brace, index + 1);
      try {
        const parsed: unknown = JSON.parse(json);
        if (typeof parsed !== 'object' || parsed === null) return null;
        return { json, record: parsed as Record<string, unknown> };
      } catch {
        return null;
      }
    }
  }
  return null;
}

function verify(json: string, raw: string, publicKey: string): boolean {
  const match = /"sign"\s*:\s*"([^"]+)"/.exec(raw);
  if (!match?.[1]) return false;
  return verifyText(json, match[1], publicKey);
}

function verifyText(content: string, sign: string, publicKey: string): boolean {
  const verifier = createVerify('RSA-SHA256');
  verifier.update(content);
  verifier.end();
  return verifier.verify(normalizePem(publicKey, 'PUBLIC KEY'), sign, 'base64');
}
