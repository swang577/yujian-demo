'use client';

import { useEffect } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ErrorState } from '@/components/ui';

/** Error boundary: friendly text and a reference (Next's digest); never the stack. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  useEffect(() => {
    // Only the digest is logged, never message text that could carry personal data.
    console.error('ui-error', error.digest ?? 'no-digest');
  }, [error]);
  return (
    <main className="wrap page-narrow page-end" id="main">
      <h1 className="h1">{t('common.error')}</h1>
      <ErrorState error={{ code: 'INTERNAL_ERROR', requestId: error.digest }} onRetry={reset} />
    </main>
  );
}
