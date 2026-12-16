import type { ProviderAck, SmsSender } from '../../ports/sms-sender';
import { joinUrl, postJson, readProviderMessageId } from '../http';

export class MockSmsSender implements SmsSender {
  constructor(private readonly baseUrl: string) {}

  async sendCode(input: { phone: string; code: string }): Promise<void> {
    await postJson(joinUrl(this.baseUrl, '/sms/send'), {
      phone: input.phone,
      template: 'sms.verify',
      params: { code: input.code },
    });
  }

  async sendMessage(input: { phone: string; templateKey: string; params: Record<string, string> }): Promise<ProviderAck> {
    const response = await postJson(joinUrl(this.baseUrl, '/sms/send'), {
      phone: input.phone,
      template: input.templateKey,
      params: input.params,
    });
    return { providerMessageId: readProviderMessageId(response) };
  }
}
