import { ConfigError, type Env } from '../../core/config/env';
import type { LlmClient } from '../../ports/llm-client';
import { MemoryLlmClient } from '../mock/memory-llm-client';
import { OpenAiLlmClient } from '../mock/openai-llm-client';

export const DASHSCOPE_COMPATIBLE_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

export function llmClientFor(env: Env): LlmClient {
  if (env.APP_ENV === 'test') return new MemoryLlmClient(env.EMBEDDING_DIMENSIONS);
  if (env.LLM_PROVIDER !== 'dashscope') return new OpenAiLlmClient(env);
  if (env.LLM_API_KEY.trim().length === 0) {
    throw new ConfigError('Invalid environment: LLM_API_KEY: dashscope requires a value');
  }
  return new OpenAiLlmClient({
    LLM_BASE_URL: DASHSCOPE_COMPATIBLE_BASE_URL,
    LLM_API_KEY: env.LLM_API_KEY,
    LLM_CHAT_MODEL: env.LLM_CHAT_MODEL,
    LLM_EMBEDDING_MODEL: env.LLM_EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS: env.EMBEDDING_DIMENSIONS,
  });
}
