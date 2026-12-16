import type { Env } from '../../core/config/env';
import { NotImplementedError } from '../../ports/not-implemented.error';
import type { ProviderAck, PushMessage, PushSender } from '../../ports/push-sender';
import { ApnsSender } from './apns';
import { JpushSender } from './jpush';
import { filled } from './request';

type PushEnv = Pick<Env, 'PUSH_PROVIDER' | 'JPUSH_APP_KEY' | 'JPUSH_MASTER_SECRET' | 'APNS_KEY_ID' | 'APNS_TEAM_ID' | 'APNS_BUNDLE_ID' | 'APNS_PRIVATE_KEY'>;

export class ChinaPushSender implements PushSender {
  private readonly jpush: JpushSender;
  private readonly apns: ApnsSender;

  constructor(private readonly env: PushEnv) {
    this.jpush = new JpushSender(env);
    this.apns = new ApnsSender(env);
  }

  async send(input: PushMessage): Promise<ProviderAck> {
    if (isIos(input.platform)) return this.sendIos(input);
    if (input.platform === 'android') return this.sendAndroid(input);
    throw new NotImplementedError('Push');
  }

  private sendIos(input: PushMessage): Promise<ProviderAck> {
    if (this.env.PUSH_PROVIDER === 'apns' || filled(this.env.APNS_KEY_ID)) return this.apns.send(input);
    if (this.env.PUSH_PROVIDER === 'jpush') return this.jpush.send(input);
    throw new NotImplementedError('APNs');
  }

  private sendAndroid(input: PushMessage): Promise<ProviderAck> {
    if (this.env.PUSH_PROVIDER === 'jpush' || filled(this.env.JPUSH_APP_KEY)) return this.jpush.send({ ...input, platform: 'android' });
    throw new NotImplementedError('JPush');
  }
}

function isIos(platform: string): boolean {
  return platform === 'ios' || platform === 'apns';
}
