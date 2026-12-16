import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { renewOn401 } from '@/modules/booking/lib/data';
import { ShopCart } from '@/modules/shop/components/cart';
import { isAddresses, isCart, isPickupPoints } from '@/modules/shop/lib/types';
import '@/components/svc.css';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('store.cart');

export default async function CartPage() {
  const { t } = await getI18n();
  const [cart, addresses, pickups] = await Promise.all([
    serverGet('shop/cart', isCart),
    serverGet('shop/addresses', isAddresses),
    serverGet('shop/pickup-points', isPickupPoints, { auth: false }),
  ]);
  renewOn401(cart, '/mall/cart');
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/mall">{t('svc.mall.title')}</Link> / {t('store.cart')}
      </div>
      <h1 className="booking-h">{t('store.cart')}</h1>
      <p className="booking-note"><Link href="/mall/orders">{t('store.orders')}</Link></p>
      {cart.ok ? (
        <ShopCart initial={cart.data} addresses={addresses.ok ? addresses.data.items : []} pickups={pickups.ok ? pickups.data.items : []} />
      ) : (
        <ServerError error={cart.error} />
      )}
    </div>
  );
}
