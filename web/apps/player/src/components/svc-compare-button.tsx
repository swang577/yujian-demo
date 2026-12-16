'use client';

import { useRouter } from 'next/navigation';
import { useI18n } from './i18n-provider';
import { isUuid } from '@/lib/uuid';

const STORE = 'ay_compare';

export function nextCompare(current: string[], id: string): string[] {
  return [...current.filter((x) => x !== id && isUuid(x)), id].slice(-3);
}

/** The pick list lives in this tab only; the compare page takes it from the URL. */
export function SvcCompareButton({ productId }: { productId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  function add() {
    let current: string[] = [];
    try {
      current = (window.sessionStorage.getItem(STORE) ?? '').split(',');
    } catch {
      // Storage can be blocked; comparing then starts from this product.
    }
    const next = nextCompare(current, productId);
    try {
      window.sessionStorage.setItem(STORE, next.join(','));
    } catch {
      // Same as above.
    }
    router.push(`/mall/compare?ids=${next.join(',')}`);
  }
  return <button type="button" className="btn o" onClick={add}>{t('svc.item.compare')}</button>;
}

export function SvcCompareClear() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn o sm"
      onClick={() => {
        try {
          window.sessionStorage.removeItem(STORE);
        } catch {
          // Nothing stored.
        }
        router.push('/mall/compare');
      }}
    >
      {t('svc.compare.clear')}
    </button>
  );
}
