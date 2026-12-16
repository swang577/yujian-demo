import type { ProviderAck, PushMessage, PushSender } from '../../ports/push-sender';
import { joinUrl, postJson, readProviderMessageId } from '../http';

export class MockPushSender implements PushSender {
  constructor(private readonly baseUrl: string) {}

  async send(input: PushMessage): Promise<ProviderAck> {
    const body: Record<string, unknown> = {
      platform: input.platform,
      tokens: input.tokens,
      title: input.title,
      body: input.body,
    };
    if (input.deepLink) body.data = { deepLink: input.deepLink };
    const response = await postJson(joinUrl(this.baseUrl, '/push/send'), body);
    return { providerMessageId: readProviderMessageId(response) };
  }
}
