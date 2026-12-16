import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { formatDateTime } from '@/lib/time';
import { isUuid } from '@/lib/uuid';
import { renewOn401 } from '@/modules/booking/lib/data';
import { yuan } from '@/modules/booking/lib/logic';
import { ShopOrderActions } from '@/modules/shop/components/order-actions';
import { isPickupPoints, isReturns, isShopOrder } from '@/modules/shop/lib/types';
import '@/components/svc.css';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('store.order');

export default async function ShopOrderPage({ params }: { params: Promise<{ shopOrderId: string }> }) {
  const [{ shopOrderId }, { t, locale }] = await Promise.all([params, getI18n()]);
  if (!isUuid(shopOrderId)) notFound();
  const [result, returns] = await Promise.all([serverGet(`shop/orders/${shopOrderId}`, isShopOrder), serverGet('shop/returns', isReturns)]);
  renewOn401(result, `/mall/orders/${shopOrderId}`);
  if (!result.ok) {
    if (result.status === 404 || result.status === 403) notFound();
    return <div className="wrap"><ServerError error={result.error} /></div>;
  }
  const order = result.data;
  const points = order.method === 'pickup' ? await serverGet('shop/pickup-points', isPickupPoints, {auth:false}) : null;
  const point = points?.ok ? points.data.items.find(p => p.id === order.locationId) : null;
  const rows: Array<[string, string]> = [
    [t('bk.detail.status'), t(`store.status.${order.status}`)],
    [t('bk.detail.no'), order.orderNo],
    [t('bk.detail.created'), formatDateTime(order.createdAt, locale)],
    [t('store.delivery'), t(`store.method.${order.method}`)],
    ...(point ? [[t('store.pickupPoint'), point.name + ' · ' + point.addressLine] as [string, string]] : []),
    ...(order.trackingNo ? [[t('store.tracking'), `${order.carrier ?? ''} ${order.trackingNo}`] as [string, string]] : []),
    ...(order.pickupCode ? [[t('store.pickupCode'), order.pickupCode] as [string, string]] : []),
    [t('store.goods'), yuan(order.goodsFen)],
    [t('store.shippingFee'), yuan(order.shippingFeeFen)],
  ];
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/mall/orders">{t('store.orders')}</Link> / {t('store.order')}
      </div>
      <div className="res">
        <div className="sec">
          <h1 className="booking-h">{t('store.order')}</h1>
          {order.kind === 'exchange' ? <p className="booking-note">{t('store.exchangeOrder')}</p> : null}
          {order.items.map((i) => (
            <div className="src" key={i.id}>
              <Link href={`/mall/${i.productId}`}>{`${i.title} ${i.subtitle} ×${i.quantity}`}</Link>
              <span className="num">{yuan(i.unitPriceFen * i.quantity)}</span>
            </div>
          ))}
          {rows.map(([k, v]) => (
            <div className="src" key={k}>
              {k}
              <span style={{ color: 'var(--ink)' }}>{v}</span>
            </div>
          ))}
          {order.status === 'awaiting_payment' ? <Link className="btn" style={{ marginTop: 12 }} href={`/order/${order.orderId}`}>{t('bk.act.pay')}</Link> : null}
        </div>
        {order.status !== 'cancelled' || returns.ok && returns.data.items.some((r) => r.shopOrderId === order.id) ? (
          <div className="sec">
            {returns.ok ? <ShopOrderActions key={order.id} order={order} returns={returns.data.items.filter((r) => r.shopOrderId === order.id)} />
              : <ServerError error={returns.error} />}
          </div>
        ) : null}
      </div>
    </div>
  );
}
