export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmClient {
  chat(input: { messages: ChatMessage[] }): Promise<{ content: string }>;
  embed(input: { text: string }): Promise<{ vector: number[] }>;
}
