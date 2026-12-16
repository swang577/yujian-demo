import type { Env } from '../../core/config/env';
import type { ChatMessage, LlmClient } from '../../ports/llm-client';
import { isRecord, postJson } from '../http';

export class OpenAiLlmClient implements LlmClient {
  constructor(
    private readonly env: Pick<
      Env,
      'LLM_BASE_URL' | 'LLM_API_KEY' | 'LLM_CHAT_MODEL' | 'LLM_EMBEDDING_MODEL' | 'EMBEDDING_DIMENSIONS'
    >,
  ) {}

  async chat(input: { messages: ChatMessage[] }): Promise<{ content: string }> {
    const body = await postJson(
      `${this.env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`,
      { model: this.env.LLM_CHAT_MODEL, messages: input.messages },
      { authorization: `Bearer ${this.env.LLM_API_KEY}` },
    );
    if (!isRecord(body) || !Array.isArray(body.choices)) return { content: '' };
    const first = body.choices[0];
    if (!isRecord(first) || !isRecord(first.message) || typeof first.message.content !== 'string') return { content: '' };
    return { content: first.message.content };
  }

  async embed(input: { text: string }): Promise<{ vector: number[] }> {
    const body = await postJson(
      `${this.env.LLM_BASE_URL.replace(/\/$/, '')}/embeddings`,
      { model: this.env.LLM_EMBEDDING_MODEL, input: input.text, dimensions: this.env.EMBEDDING_DIMENSIONS },
      { authorization: `Bearer ${this.env.LLM_API_KEY}` },
    );
    if (!isRecord(body) || !Array.isArray(body.data)) return { vector: [] };
    const first = body.data[0];
    if (!isRecord(first) || !Array.isArray(first.embedding)) return { vector: [] };
    return { vector: first.embedding.filter((value): value is number => typeof value === 'number') };
  }
}
