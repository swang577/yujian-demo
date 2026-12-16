import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { formatDateTime } from '@/lib/time';
import { renewOn401 } from '@/modules/booking/lib/data';
import { yuan } from '@/modules/booking/lib/logic';
import { isShopOrders } from '@/modules/shop/lib/types';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('store.orders');

export default async function ShopOrdersPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const [{ t, locale }, { cursor }] = await Promise.all([getI18n(), searchParams]);
  const query = new URLSearchParams({ limit: '30', ...(cursor ? { cursor } : {}) });
  const result = renewOn401(await serverGet(`shop/orders?${query}`, isShopOrders), '/mall/orders');
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/mall">{t('svc.mall.title')}</Link> / {t('store.orders')}
      </div>
      <h1 className="booking-h">{t('store.orders')}</h1>
      <p className="booking-note"><Link href="/mall/cart">{t('store.cart')}</Link></p>
      {!result.ok ? (
        <ServerError error={result.error} />
      ) : result.data.items.length === 0 ? (
        <p className="tip">{t('store.noOrders')}</p>
      ) : (
        <div className="sec">
          {result.data.items.map((o) => (
            <Link className="src" key={o.id} href={`/mall/orders/${o.id}`}>
              <span style={{ color: 'var(--ink)' }}>
                {o.kind === 'exchange' && <b>{locale === 'en' ? 'Replacement · ' : '换货补发 · '}</b>}
                {o.items.map((i) => `${i.title} ×${i.quantity}`).join('、')}
                <br />
                {o.orderNo} · {formatDateTime(o.createdAt, locale)} · {t(`store.method.${o.method}`)}
              </span>
              <span>
                {t(`store.status.${o.status}`)} · <b className="num">{o.kind === 'exchange' ? (locale === 'en' ? 'No charge' : '无需付款') : yuan(o.goodsFen + o.shippingFeeFen)}</b>
              </span>
            </Link>
          ))}
          {result.data.nextCursor ? <Link className="btn o sm" href={`/mall/orders?cursor=${encodeURIComponent(result.data.nextCursor)}`}>{t('bk.orders.more')}</Link> : null}
        </div>
      )}
    </div>
  );
}
