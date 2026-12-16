import type { ProviderAck, SmsSender } from '../../ports/sms-sender';

export class MemorySmsSender implements SmsSender {
  readonly sent: { phone: string; code: string }[] = [];
  readonly messages: { phone: string; templateKey: string; params: Record<string, string> }[] = [];

  async sendCode(input: { phone: string; code: string }): Promise<void> {
    this.sent.push({ phone: input.phone, code: input.code });
  }

  async sendMessage(input: { phone: string; templateKey: string; params: Record<string, string> }): Promise<ProviderAck> {
    const providerMessageId = `mem-sms-${this.messages.length + 1}`;
    this.messages.push({ phone: input.phone, templateKey: input.templateKey, params: { ...input.params } });
    return { providerMessageId };
  }
}
