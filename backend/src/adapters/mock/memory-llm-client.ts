import type { ChatMessage, LlmClient } from '../../ports/llm-client';

export class MemoryLlmClient implements LlmClient {
  constructor(private readonly dimensions: number) {}

  async chat(_input: { messages: ChatMessage[] }): Promise<{ content: string }> {
    return { content: '' };
  }

  async embed(_input: { text: string }): Promise<{ vector: number[] }> {
    return { vector: Array.from({ length: this.dimensions }, () => 0) };
  }
}
