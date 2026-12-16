import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { resolveLocale, type AppLocale } from './messages';

export interface RequestContextState {
  requestId: string;
  locale?: AppLocale;
  ip?: string;
}

export const requestContext = new AsyncLocalStorage<RequestContextState>();

export function currentRequestId(): string {
  return requestContext.getStore()?.requestId ?? 'unknown';
}

export function currentLocale(): AppLocale {
  return requestContext.getStore()?.locale ?? 'zh-CN';
}

export function currentIp(): string {
  return requestContext.getStore()?.ip ?? '0.0.0.0';
}

const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function resolveRequestId(header: string | undefined): string {
  if (header && REQUEST_ID.test(header)) return header;
  return randomUUID();
}

export function enterRequestContext(input: { requestIdHeader?: string; acceptLanguage?: string; ip?: string }): string {
  const requestId = resolveRequestId(input.requestIdHeader);
  requestContext.enterWith({
    requestId,
    locale: resolveLocale(input.acceptLanguage),
    ip: input.ip && input.ip.length > 0 ? input.ip : '0.0.0.0',
  });
  return requestId;
}
