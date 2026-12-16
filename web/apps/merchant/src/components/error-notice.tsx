'use client';

import { ApiError } from '@/lib/bff-client';
import { describeError } from '@/lib/errors';
import { common, type Locale } from '@/lib/i18n';

/** Mapped backend error with a fix hint. Never shows the backend `message`. */
export function ErrorNotice({ error, locale, onRetry }: { error: unknown; locale: Locale; onRetry?: () => void }) {
  const code = error instanceof ApiError ? error.code : 'INTERNAL_ERROR';
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  const v = describeError(code, locale, requestId);
  const c = common(locale);
  return (
    <div className="notice notice-err" role="alert">
      <b>{v.message}</b>
      <span>{locale === 'en' ? ' — ' : '，'}{v.hint}</span>
      {v.requestId ? <small className="reqid"> {c.requestId}: <code>{v.requestId}</code></small> : null}
      {onRetry ? (
        <button type="button" className="btn btn-sm" onClick={onRetry}>{c.retry}</button>
      ) : null}
    </div>
  );
}

export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 && error.code !== 'CSRF_MISMATCH');
}
