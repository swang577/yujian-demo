import type { Env } from '../../core/config/env';
import type { ProviderAck, PushMessage, PushSender } from '../../ports/push-sender';
import { filled, parseJson, postSigned } from './request';

const ENDPOINT = 'https://api.jpush.cn/v3/push';

export class JpushSender implements PushSender {
  constructor(private readonly env: Pick<Env, 'JPUSH_APP_KEY' | 'JPUSH_MASTER_SECRET'>) {}

  async send(input: PushMessage): Promise<ProviderAck> {
    if (!filled(this.env.JPUSH_APP_KEY) || !filled(this.env.JPUSH_MASTER_SECRET)) throw new Error('JPush credentials are missing');
    if (input.tokens.length === 0) throw new Error('JPush tokens are missing');
    const platform = input.platform === 'ios' || input.platform === 'apns' ? 'ios' : 'android';
    const notification =
      platform === 'ios'
        ? { ios: { alert: { title: input.title, body: input.body }, extras: extras(input.deepLink) } }
        : { android: { alert: input.body, title: input.title, extras: extras(input.deepLink) } };
    const body = JSON.stringify({
      platform,
      audience: { registration_id: input.tokens },
      notification,
    });
    const token = Buffer.from(`${this.env.JPUSH_APP_KEY}:${this.env.JPUSH_MASTER_SECRET}`).toString('base64');
    const payload = parseJson(await postSigned(ENDPOINT, body, { 'content-type': 'application/json', authorization: `Basic ${token}` }));
    const id = payload.msg_id;
    if (typeof id !== 'string' && typeof id !== 'number') throw new Error('JPush rejected the message');
    return { providerMessageId: String(id) };
  }
}

function extras(deepLink: string | undefined): Record<string, string> | undefined {
  return deepLink ? { deepLink } : undefined;
}
