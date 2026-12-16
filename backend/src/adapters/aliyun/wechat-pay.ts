import { createSign, randomUUID } from 'node:crypto';
import type { Env } from '../../core/config/env';
import type {
  PaymentCreateInput,
  PaymentNotification,
  PaymentNotificationInput,
  PaymentProvider,
  PaymentQueryResult,
  PaymentRefundInput,
  PaymentRefundResult,
} from '../../ports/payment-provider';
import { NotImplementedError } from '../../ports/not-implemented.error';
import { normalizePem } from './pem';
import { assertLivePayment, type PaymentsLive } from './payments';
import { filled, getSigned, parseJson, postSigned } from './request';
import { parseWechatNotification } from './wechat-notify';

const HOST = 'https://api.mch.weixin.qq.com';

type WechatEnv = Pick<
  Env,
  'WECHAT_PAY_APP_ID' | 'WECHAT_PAY_MCH_ID' | 'WECHAT_PAY_CERT_SERIAL' | 'WECHAT_PAY_PRIVATE_KEY' | 'WECHAT_PAY_API_V3_KEY' | 'PAYMENT_NOTIFY_BASE_URL'
> &
  Partial<Pick<Env, 'WECHAT_PAY_PLATFORM_PUBLIC_KEY' | 'WECHAT_PAY_PLATFORM_SERIAL'>>;

/** WeChat allows 6 to 32 characters here. A UUID without its dashes is 32 and still reads back as the same UUID. */
function tradeNo(outTradeNo: string): string {
  return outTradeNo.replace(/-/g, '');
}

/** Only letters, digits and `_-|*@` are allowed, up to 64. */
function refundNo(outRefundNo: string): string {
  return outRefundNo.replace(/[^0-9A-Za-z_\-|*@]/g, '_').slice(0, 64);
}

export class WechatPayProvider implements PaymentProvider {
  readonly idempotentRefunds = true;
  readonly channel = 'wechatpay' as const;

  constructor(
    private readonly env: WechatEnv,
    private readonly live: PaymentsLive,
  ) {}

  async createPayment(input: PaymentCreateInput): Promise<{ providerRef: string; clientPayload?: Record<string, string> }> {
    await assertLivePayment(this.live, this.ready(), 'WeChat Pay');
    const path = '/v3/pay/transactions/app';
    const body = JSON.stringify({
      appid: this.env.WECHAT_PAY_APP_ID,
      mchid: this.env.WECHAT_PAY_MCH_ID,
      description: input.subject,
      out_trade_no: tradeNo(input.orderId),
      notify_url: notifyUrl(this.env.PAYMENT_NOTIFY_BASE_URL, 'wechatpay'),
      amount: { total: input.amountCents, currency: 'CNY' },
      ...(input.expiresAt ? { time_expire: input.expiresAt.toISOString().replace(/\.\d{3}Z$/, '+00:00') } : {}),
    });
    const payload = parseJson(await this.post(path, body));
    if (typeof payload.prepay_id !== 'string' || payload.prepay_id.length === 0) throw new Error('WeChat Pay rejected the order');
    return { providerRef: payload.prepay_id, clientPayload: this.appInvoke(payload.prepay_id) };
  }

  /** Callbacks do not depend on `payments.live`: money that has moved is recorded either way. */
  parseNotification(input: PaymentNotificationInput): PaymentNotification {
    const platformPublicKey = this.env.WECHAT_PAY_PLATFORM_PUBLIC_KEY ?? '';
    const platformSerial = this.env.WECHAT_PAY_PLATFORM_SERIAL ?? '';
    if (!this.ready() || !filled(platformPublicKey) || !filled(platformSerial)) throw new NotImplementedError('WeChat Pay callback');
    return parseWechatNotification(
      {
        appId: this.env.WECHAT_PAY_APP_ID,
        mchId: this.env.WECHAT_PAY_MCH_ID,
        apiV3Key: this.env.WECHAT_PAY_API_V3_KEY,
        platformPublicKey,
        platformSerial,
      },
      input,
    );
  }

  /** What the app hands to the WeChat SDK to open the payment sheet. */
  private appInvoke(prepayId: string): Record<string, string> {
    const appid = this.env.WECHAT_PAY_APP_ID;
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const noncestr = randomUUID().replace(/-/g, '');
    return {
      appid,
      partnerid: this.env.WECHAT_PAY_MCH_ID,
      prepayid: prepayId,
      prepayId,
      mchId: this.env.WECHAT_PAY_MCH_ID,
      package: 'Sign=WXPay',
      noncestr,
      timestamp,
      sign: this.sign(`${appid}\n${timestamp}\n${noncestr}\n${prepayId}\n`),
    };
  }

  private sign(message: string): string {
    const signer = createSign('RSA-SHA256');
    signer.update(message);
    signer.end();
    return signer.sign(normalizePem(this.env.WECHAT_PAY_PRIVATE_KEY, 'PRIVATE KEY'), 'base64');
  }

  // Refunding and asking work with `payments.live` off: the switch stops new charges, not money already taken.
  async refundPayment(input: PaymentRefundInput): Promise<PaymentRefundResult> {
    this.assertConfigured();
    if (!Number.isInteger(input.orderAmountFen) || input.orderAmountFen < 1) {
      throw new Error('WeChat Pay refund is missing the original amount');
    }
    const body = JSON.stringify({
      out_trade_no: tradeNo(input.outTradeNo),
      out_refund_no: refundNo(input.outRefundNo),
      ...(input.providerTransactionId ? { transaction_id: input.providerTransactionId } : {}),
      notify_url: notifyUrl(this.env.PAYMENT_NOTIFY_BASE_URL, 'wechatpay'),
      amount: { refund: input.amountFen, total: input.orderAmountFen, currency: 'CNY' },
    });
    const payload = parseJson(await this.post('/v3/refund/domestic/refunds', body));
    if (typeof payload.refund_id !== 'string' || payload.refund_id.length === 0) throw new Error('WeChat Pay rejected the refund');
    if (payload.status === 'CLOSED' || payload.status === 'ABNORMAL') throw new Error(`WeChat Pay refund ${payload.status}`);
    return { providerRefundId: payload.refund_id, status: payload.status === 'SUCCESS' ? 'succeeded' : 'pending' };
  }

  async queryPayment(input: { outTradeNo: string }): Promise<PaymentQueryResult> {
    this.assertConfigured();
    const path = `/v3/pay/transactions/out-trade-no/${tradeNo(input.outTradeNo)}?mchid=${this.env.WECHAT_PAY_MCH_ID}`;
    let answered: string;
    try {
      answered = await getSigned(`${HOST}${path}`, this.headers('GET', path, ''));
    } catch (error) {
      // 404: no such order, the buyer never got as far as paying.
      if (error instanceof Error && error.message.endsWith('status 404')) return { paid: false };
      throw error;
    }
    const payload = parseJson(answered);
    if (payload.trade_state !== 'SUCCESS' || typeof payload.transaction_id !== 'string') return { paid: false };
    const amount = payload.amount as { total?: unknown } | undefined;
    return {
      paid: true,
      providerTransactionId: payload.transaction_id,
      amountFen: typeof amount?.total === 'number' ? amount.total : undefined,
    };
  }

  private assertConfigured(): void {
    if (!this.ready()) throw new NotImplementedError('WeChat Pay');
  }

  private ready(): boolean {
    return [
      this.env.WECHAT_PAY_APP_ID,
      this.env.WECHAT_PAY_MCH_ID,
      this.env.WECHAT_PAY_CERT_SERIAL,
      this.env.WECHAT_PAY_PRIVATE_KEY,
      this.env.WECHAT_PAY_API_V3_KEY,
    ].every(filled);
  }

  private post(path: string, body: string): Promise<string> {
    return postSigned(`${HOST}${path}`, body, this.headers('POST', path, body));
  }

  private headers(method: 'GET' | 'POST', path: string, body: string): Record<string, string> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomUUID().replace(/-/g, '');
    const message = `${method}\n${path}\n${timestamp}\n${nonce}\n${body}\n`;
    const signature = this.sign(message);
    const authorization = `WECHATPAY2-SHA256-RSA2048 mchid="${this.env.WECHAT_PAY_MCH_ID}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${this.env.WECHAT_PAY_CERT_SERIAL}"`;
    return {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization,
      'user-agent': 'aiyundong-backend',
    };
  }
}

function notifyUrl(base: string, provider: string): string {
  return `${base.replace(/\/$/, '')}/v1/commerce/webhooks/${provider}`;
}
