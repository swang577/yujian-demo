'use client';

import { useRouter } from 'next/navigation';
import { Button } from './ui';
import { useI18n } from './i18n-provider';

/** Re-run the server component reads without a full reload. */
export function RetryButton() {
  const router = useRouter();
  const { t } = useI18n();
  return (
    <Button variant="secondary" onClick={() => router.refresh()}>
      {t('common.retry')}
    </Button>
  );
}
