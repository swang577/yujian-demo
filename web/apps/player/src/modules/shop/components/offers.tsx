import Link from 'next/link';
import { getI18n } from '@/lib/i18n/server';
import type { ApiResult } from '@/lib/api-result';
import type { ShopListing } from '../lib/types';
import { AddToCart } from './add-to-cart';

/** The platform's listings of one catalogue product. */
export async function ShopOffers({ result }: { result: ApiResult<{items: ShopListing[]}> }) {
  const { t } = await getI18n();
  if (!result.ok) return <p className="svc-note">{t('store.unavailable')}</p>;
  if (result.data.items.length === 0) return <p className="svc-note">{t('store.notOnSale')}</p>;
  return (
    <div>
      {result.data.items.map((l) => (
        <AddToCart key={l.id} listing={l} />
      ))}
      <Link href="/mall/cart" className="lk2">{t('store.cart')}</Link>
    </div>
  );
}
