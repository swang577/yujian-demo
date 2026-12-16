'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { yuan } from '@/modules/booking/lib/logic';
import { isCart, type ShopListing } from '../lib/types';

/** One sellable variant: price, stock and an add button that keeps what is already in the cart. */
export function AddToCart({ listing }: { listing: ShopListing }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  async function add() {
    setBusy(true);
    setError(null);
    const cart = await apiRequest('GET', 'shop/cart', undefined, { guard: isCart });
    if (!cart.ok) {
      setBusy(false);
      return setError(cart.error);
    }
    const quantity = (cart.data.items.find((i) => i.listingId === listing.id)?.quantity ?? 0) + 1;
    const res = await apiRequest('PUT', `shop/cart/items/${listing.id}`, { quantity }, { guard: isCart });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setAdded(quantity);
  }

  return (
    <div className="src">
      <span>
        {listing.sizeLabel ?? t('store.oneSize')} · <b className="num">{yuan(listing.priceFen)}</b>
      </span>
      <span>
        {added !== null ? (
          <Link href="/mall/cart" role="status">{t('store.added', { n: added })} </Link>
        ) : null}
        <button type="button" className="btn sm" disabled={busy || !listing.inStock} onClick={() => void add()}>
          {listing.inStock ? t('store.add') : t('store.soldOut')}
        </button>
        <FormError error={error} />
      </span>
    </div>
  );
}
