import { createSign } from 'node:crypto';
import { connect, constants } from 'node:http2';
import type { Env } from '../../core/config/env';
import type { ProviderAck, PushMessage, PushSender } from '../../ports/push-sender';
import { NotImplementedError } from '../../ports/not-implemented.error';
import { normalizePem } from './pem';
import { filled } from './request';

const HOST = 'https://api.push.apple.com';

export class ApnsSender implements PushSender {
  constructor(private readonly env: Pick<Env, 'APNS_KEY_ID' | 'APNS_TEAM_ID' | 'APNS_BUNDLE_ID' | 'APNS_PRIVATE_KEY'>) {}

  async send(input: PushMessage): Promise<ProviderAck> {
    if (!this.ready()) throw new Error('APNs credentials are missing');
    if (input.platform !== 'ios' && input.platform !== 'apns') throw new NotImplementedError('APNs');
    if (input.tokens.length === 0) throw new Error('APNs tokens are missing');
    const jwt = this.token();
    const payload = JSON.stringify({
      aps: { alert: { title: input.title, body: input.body } },
      ...(input.deepLink ? { deepLink: input.deepLink } : {}),
    });
    const ids: string[] = [];
    for (const device of input.tokens) {
      ids.push(await postApns({ token: device, jwt, topic: this.env.APNS_BUNDLE_ID, payload }));
    }
    const id = ids.find((value) => value.length > 0);
    if (!id) throw new Error('APNs rejected the message');
    return { providerMessageId: id };
  }

  private ready(): boolean {
    return [this.env.APNS_KEY_ID, this.env.APNS_TEAM_ID, this.env.APNS_BUNDLE_ID, this.env.APNS_PRIVATE_KEY].every(filled);
  }

  private token(): string {
    const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: this.env.APNS_KEY_ID })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ iss: this.env.APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) })).toString('base64url');
    const signer = createSign('SHA256');
    signer.update(`${header}.${claims}`);
    signer.end();
    const signature = signer.sign({ key: normalizePem(this.env.APNS_PRIVATE_KEY, 'PRIVATE KEY'), dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return `${header}.${claims}.${signature}`;
  }
}

function postApns(input: { token: string; jwt: string; topic: string; payload: string }): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = connect(HOST);
    let settled = false;
    const finish = (error?: Error, id?: string) => {
      if (settled) return;
      settled = true;
      client.close();
      if (error) reject(error);
      else resolve(id ?? '');
    };
    client.once('error', (error) => finish(error));
    client.setTimeout(10_000, () => finish(new Error('APNs request timed out')));
    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${encodeURIComponent(input.token)}`,
      authorization: `bearer ${input.jwt}`,
      'apns-topic': input.topic,
      'apns-push-type': 'alert',
      'content-type': 'application/json',
    });
    req.on('response', (headers) => {
      const status = Number(headers[constants.HTTP2_HEADER_STATUS] ?? 0);
      const id = typeof headers['apns-id'] === 'string' ? headers['apns-id'] : '';
      req.resume();
      req.on('end', () => {
        if (status !== 200) finish(new Error(`Provider request failed with status ${status}`));
        else finish(undefined, id);
      });
    });
    req.on('error', (error) => finish(error));
    req.end(input.payload);
  });
}
