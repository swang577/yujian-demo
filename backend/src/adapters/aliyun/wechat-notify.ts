import { createDecipheriv, createVerify } from 'node:crypto';
import { NotificationRejected, type PaymentNotification, type PaymentNotificationInput } from '../../ports/payment-provider';
import { normalizePem } from './pem';

/**
 * WeChat Pay v3 callbacks: signed with WeChat's platform key, payload sealed with the merchant's APIv3 key.
 * Written from the published format and tested with locally generated keys only; never run against WeChat.
 */
export interface WechatNotifyKeys {
  appId: string;
  mchId: string;
  apiV3Key: string;
  platformPublicKey: string;
  /** `Wechatpay-Serial` of that key: a public key id (`PUB_KEY_ID_...`) or a platform certificate serial. */
  platformSerial: string;
}

/** A callback signed longer ago than this is a replay. WeChat signs every redelivery afresh. */
const MAX_SKEW_MS = 5 * 60 * 1000;

export function parseWechatNotification(keys: WechatNotifyKeys, input: PaymentNotificationInput): PaymentNotification {
  const header = (name: string) => {
    const value = input.headers[name];
    const first = Array.isArray(value) ? value[0] : value;
    if (!first) throw new NotificationRejected('signature');
    return first;
  };
  const timestamp = header('wechatpay-timestamp');
  const nonce = header('wechatpay-nonce');
  const signature = header('wechatpay-signature');
  if (header('wechatpay-serial') !== keys.platformSerial) throw new NotificationRejected('signature');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${timestamp}\n${nonce}\n`);
  verifier.update(input.rawBody);
  verifier.update('\n');
  verifier.end();
  if (!verifier.verify(normalizePem(keys.platformPublicKey, 'PUBLIC KEY'), signature, 'base64')) throw new NotificationRejected('signature');
  if (!/^\d+$/.test(timestamp) || Math.abs(input.now.getTime() - Number(timestamp) * 1000) > MAX_SKEW_MS) {
    throw new NotificationRejected('stale');
  }

  const envelope = object(json(input.rawBody.toString('utf8')));
  const data = open(keys.apiV3Key, object(envelope.resource));
  const eventType = text(envelope.event_type);
  if (data.mchid !== keys.mchId) throw new NotificationRejected('merchant');
  const amount = object(data.amount);

  if (eventType === 'TRANSACTION.SUCCESS') {
    if (data.appid !== keys.appId) throw new NotificationRejected('merchant');
    if (data.trade_state !== 'SUCCESS') return { kind: 'ignored' };
    if (amount.currency !== undefined && amount.currency !== 'CNY') throw new NotificationRejected('malformed');
    return {
      kind: 'capture',
      outTradeNo: text(data.out_trade_no),
      providerTransactionId: text(data.transaction_id),
      amountFen: fen(amount.total),
    };
  }
  if (eventType.startsWith('REFUND.')) {
    return {
      kind: 'refund',
      outTradeNo: text(data.out_trade_no),
      outRefundNo: text(data.out_refund_no),
      providerRefundId: text(data.refund_id),
      amountFen: fen(amount.refund),
      succeeded: data.refund_status === 'SUCCESS',
    };
  }
  return { kind: 'ignored' };
}

function open(apiV3Key: string, resource: Record<string, unknown>): Record<string, unknown> {
  if (resource.algorithm !== 'AEAD_AES_256_GCM') throw new NotificationRejected('malformed');
  const sealed = Buffer.from(text(resource.ciphertext), 'base64');
  if (sealed.length <= 16) throw new NotificationRejected('malformed');
  let plain: string;
  try {
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(apiV3Key, 'utf8'), Buffer.from(text(resource.nonce), 'utf8'), {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(typeof resource.associated_data === 'string' ? resource.associated_data : '', 'utf8'));
    decipher.setAuthTag(sealed.subarray(-16));
    plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]).toString('utf8');
  } catch {
    throw new NotificationRejected('signature');
  }
  return object(json(plain));
}

function json(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new NotificationRejected('malformed');
  }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new NotificationRejected('malformed');
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw new NotificationRejected('malformed');
  return value;
}

function fen(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new NotificationRejected('malformed');
  return value;
}
