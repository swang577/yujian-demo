import { createVerify } from 'node:crypto';
import { NotificationRejected, type PaymentNotification, type PaymentNotificationInput } from '../../ports/payment-provider';
import { normalizePem } from './pem';

/**
 * Alipay's asynchronous payment notice: a signed form post. Written from the published format and tested with locally
 * generated keys only; never run against Alipay. Refunds answer at once, so no refund notice is acted on.
 */
export interface AlipayNotifyKeys {
  appId: string;
  /** The merchant's own Alipay id (2088...), so that another merchant's notice is never taken for ours. */
  sellerId: string;
  alipayPublicKey: string;
}

export function parseAlipayNotification(keys: AlipayNotifyKeys, input: PaymentNotificationInput): PaymentNotification {
  const form = new URLSearchParams(input.rawBody.toString('utf8'));
  const names = [...form.keys()];
  // A repeated field could be signed one way and read another.
  if (new Set(names).size !== names.length) throw new NotificationRejected('malformed');
  const signature = form.get('sign');
  if (!signature || form.get('sign_type') !== 'RSA2') throw new NotificationRejected('signature');
  const content = names
    .filter((name) => name !== 'sign' && name !== 'sign_type')
    .sort()
    .map((name) => `${name}=${form.get(name)}`)
    .join('&');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(content);
  verifier.end();
  if (!verifier.verify(normalizePem(keys.alipayPublicKey, 'PUBLIC KEY'), signature, 'base64')) throw new NotificationRejected('signature');

  if (form.get('app_id') !== keys.appId || form.get('seller_id') !== keys.sellerId) throw new NotificationRejected('merchant');
  const status = form.get('trade_status');
  if (status !== 'TRADE_SUCCESS' && status !== 'TRADE_FINISHED') return { kind: 'ignored' };
  const outTradeNo = form.get('out_trade_no');
  const transaction = form.get('trade_no');
  const amount = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(form.get('total_amount') ?? '');
  if (!outTradeNo || !transaction || !amount) throw new NotificationRejected('malformed');
  const amountFen = Number(amount[1]) * 100 + Number((amount[2] ?? '').padEnd(2, '0'));
  return { kind: 'capture', outTradeNo, providerTransactionId: transaction, amountFen };
}
