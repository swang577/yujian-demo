export interface SmsMessage {
  phone: string;
  templateKey: string;
  params: Record<string, string>;
}

export interface ProviderAck {
  providerMessageId: string;
}

/** The message type has no approved provider template, so nothing was sent. */
export class SmsTemplateNotConfiguredError extends Error {}

export interface SmsSender {
  sendCode(input: { phone: string; code: string }): Promise<void>;
  sendMessage(input: SmsMessage): Promise<ProviderAck>;
}
