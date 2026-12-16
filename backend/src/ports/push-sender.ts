export interface PushMessage {
  platform: string;
  tokens: string[];
  title: string;
  body: string;
  deepLink?: string;
}

export interface ProviderAck {
  providerMessageId: string;
}

export interface PushSender {
  send(input: PushMessage): Promise<ProviderAck>;
}
