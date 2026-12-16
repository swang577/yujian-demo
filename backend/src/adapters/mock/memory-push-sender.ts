import type { ProviderAck, PushMessage, PushSender } from '../../ports/push-sender';

export class MemoryPushSender implements PushSender {
  readonly sent: PushMessage[] = [];
  readonly failPlatforms = new Set<string>();
  failuresRemaining = 0;
  hardError: Error | null = null;

  async send(input: PushMessage): Promise<ProviderAck> {
    if (this.hardError) throw this.hardError;
    if (this.failPlatforms.has(input.platform) || this.failuresRemaining > 0) {
      if (!this.failPlatforms.has(input.platform)) this.failuresRemaining -= 1;
      throw new Error('PUSH_PROVIDER_ERROR');
    }
    const providerMessageId = `mem-push-${this.sent.length + 1}`;
    this.sent.push({
      platform: input.platform,
      tokens: [...input.tokens],
      title: input.title,
      body: input.body,
      deepLink: input.deepLink,
    });
    return { providerMessageId };
  }
}
