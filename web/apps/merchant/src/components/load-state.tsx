'use client';

import { common, type Locale } from '@/lib/i18n';
import { ErrorNotice } from './error-notice';

/** Loading or failed, with retry; nothing once data is there. */
export function LoadState({ locale, loading, error, onRetry, has }: { locale: Locale; loading: boolean; error: unknown; onRetry: () => void; has: boolean }) {
  if (error) return <ErrorNotice error={error} locale={locale} onRetry={onRetry} />;
  if (loading && !has) return <p className="help-text" role="status">{common(locale).loading}…</p>;
  return null;
}
