export type ChatMessage = {
  role?: string;
  content?: unknown;
};

const SOURCE = /\[source:[^\]]+\]/g;

export function contentText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      if (typeof part === "string") {
        return part;
      }
      if (part && typeof part === "object" && "text" in part) {
        const text = (part as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      }
      return "";
    })
    .join("");
}

export function assistantReply(messages: ChatMessage[]): string {
  let lastUser = "";
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "user") {
      lastUser = contentText(message.content);
      break;
    }
  }
  const sources: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    if (message.role === "user") {
      continue;
    }
    for (const match of contentText(message.content).matchAll(SOURCE)) {
      const marker = match[0];
      if (!seen.has(marker)) {
        seen.add(marker);
        sources.push(marker);
      }
    }
  }
  if (sources.length === 0) {
    return lastUser;
  }
  return `${lastUser}\n\n${sources.join(" ")}`;
}

export function tokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
