import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import { embed } from "./embed.js";
import { assistantReply, contentText, tokenCount, type ChatMessage } from "./text.js";

export type AppOptions = {
  logger?: boolean;
};

const MODELS = [
  { id: "mock-chat", object: "model", created: 0, owned_by: "aiyundong" },
  { id: "mock-embedding", object: "model", created: 0, owned_by: "aiyundong" },
];

function completionId(content: string): string {
  return `chatcmpl-${createHash("sha256").update(content).digest("hex").slice(0, 12)}`;
}

function sseStream(model: string, content: string): Readable {
  const id = completionId(content);
  const base = { id, object: "chat.completion.chunk", created: 0, model };
  const lines: string[] = [];
  const push = (payload: unknown) => {
    lines.push(`data: ${JSON.stringify(payload)}\n\n`);
  };
  push({ ...base, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] });
  const size = 12;
  if (content.length === 0) {
    push({ ...base, choices: [{ index: 0, delta: { content: "" }, finish_reason: null }] });
  }
  for (let index = 0; index < content.length; index += size) {
    push({
      ...base,
      choices: [{ index: 0, delta: { content: content.slice(index, index + size) }, finish_reason: null }],
    });
  }
  push({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  lines.push("data: [DONE]\n\n");
  return Readable.from(lines);
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.get("/health", async () => ({ status: "ok", service: "llm-mock" }));

  app.get("/v1/models", async () => ({ object: "list", data: MODELS }));

  app.post<{
    Body: { model?: string; messages?: ChatMessage[]; stream?: boolean };
  }>("/v1/chat/completions", async (request, reply) => {
    const messages = request.body?.messages;
    if (!Array.isArray(messages)) {
      return reply.code(400).send({
        error: { message: "messages is required", type: "invalid_request_error" },
      });
    }
    const model = request.body.model || "mock-chat";
    const content = assistantReply(messages);
    if (request.body.stream) {
      return reply.header("content-type", "text/event-stream; charset=utf-8").header("cache-control", "no-cache").send(sseStream(model, content));
    }
    const prompt = messages.map((message) => contentText(message.content)).join("\n");
    const promptTokens = tokenCount(prompt);
    const completionTokens = tokenCount(content);
    return {
      id: completionId(content),
      object: "chat.completion",
      created: 0,
      model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: "stop",
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
  });

  app.post<{
    Body: { model?: string; input?: unknown; dimensions?: number };
  }>("/v1/embeddings", async (request, reply) => {
    const input = request.body?.input;
    const texts = typeof input === "string" ? [input] : Array.isArray(input) ? input : undefined;
    if (!texts || texts.some((item) => typeof item !== "string")) {
      return reply.code(400).send({
        error: { message: "input must be a string or array of strings", type: "invalid_request_error" },
      });
    }
    const dimensions = request.body.dimensions ?? 1024;
    if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 4096) {
      return reply.code(400).send({
        error: { message: "dimensions must be an integer from 1 to 4096", type: "invalid_request_error" },
      });
    }
    const model = request.body.model || "mock-embedding";
    const promptTokens = texts.reduce((sum, text) => sum + tokenCount(text), 0);
    return {
      object: "list",
      data: texts.map((text, index) => ({
        object: "embedding",
        index,
        embedding: embed(text, dimensions),
      })),
      model,
      usage: { prompt_tokens: promptTokens, total_tokens: promptTokens },
    };
  });

  return app;
}
