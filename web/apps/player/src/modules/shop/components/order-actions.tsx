'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ConfirmDialog, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { useClock } from '@/lib/use-clock';
import { newKey } from '@/lib/uuid';
import { yuan } from '@/modules/booking/lib/logic';
import { isListings, isReturn, isShopOrder, type ShopListing, type ShopOrder, type ShopReturn } from '../lib/types';

const CANCELLABLE = ['awaiting_payment', 'paid', 'picking', 'ready_for_pickup', 'cancelling'];
const RETURNABLE = ['shipped', 'delivered', 'collected'];

/** Cancel before dispatch, confirm receipt, and ask for a return or exchange. */
export function ShopOrderActions({ order, returns }: { order: ShopOrder; returns: ShopReturn[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const now = useClock();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [confirm, setConfirm] = useState<'cancel' | 'received' | null>(null);
  const remaining = order.items.map(line => ({
    ...line,
    quantity: line.quantity - returns.filter(r => !['cancelled', 'rejected'].includes(r.status))
      .flatMap(r => r.items).reduce((n, i) => n + (i.itemId === line.id ? i.quantity : 0), 0),
  })).filter(line => line.quantity > 0);
  const [itemId, setItemId] = useState(remaining[0]?.id ?? '');
  const [loading, setLoading] = useState(false);
  const lookup = useRef(0);
  const [quantity, setQuantity] = useState(1);
  const [kind, setKind] = useState<'return' | 'exchange'>('return');
  const [reason, setReason] = useState('');
  const [options, setOptions] = useState<ShopListing[]>([]);
  const [exchangeId, setExchangeId] = useState('');
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const item = remaining.find((i) => i.id === itemId) ?? remaining[0];
  const windowOpen = RETURNABLE.includes(order.status) && (!order.returnDeadline || now < Date.parse(order.returnDeadline));

  async function run(method: string, path: string, body: unknown, guard: (v: unknown) => v is unknown, key?: string) {
    setBusy(true);
    setError(null);
    const res = await apiRequest(method, path, body, { guard, idempotencyKey: key });
    setBusy(false);
    setConfirm(null);
    if (!res.ok) setError(res.error);
    router.refresh();
    return res.ok;
  }

  async function chooseKind(next: 'return' | 'exchange') {
    const serial = ++lookup.current;
    setOptions([]);
    setError(null);
    setKind(next);
    setExchangeId('');
    if (next !== 'exchange' || !item) return;
    setLoading(true);
    const res = await apiRequest('GET', `shop/listings?productId=${item.productId}&limit=30`, undefined, { guard: isListings });
    if (serial !== lookup.current) return;
    setLoading(false);
    if (res.ok) {
      const current = res.data.items.find(l => l.id === item.listingId);
      setOptions(res.data.items.filter(l => l.inStock && l.productId === item.productId &&
        (l.priceFen === item.unitPriceFen || l.priceFen === current?.priceFen)));
    }
    else setError(res.error);
  }

  async function request() {
    if (!item || busy || !Number.isInteger(quantity) || quantity < 1 || quantity > item.quantity) return;
    const body = { kind, items: [{ itemId: item.id, quantity, ...(kind === 'exchange' ? { exchangeListingId: exchangeId } : {}) }], ...(reason.trim() ? { reason: reason.trim() } : {}) };
    const signature = JSON.stringify(body);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: newKey() };
    if (await run('POST', `shop/orders/${order.id}/returns`, body, isReturn, attempt.current.key)) {
      // done: the same words again are a new return, with a new key
      attempt.current = null;
      setReason('');
      setQuantity(1);
      setKind('return');
      setExchangeId('');
    }
  }

  return (
    <>
      <FormError error={error} />
      {order.status === 'shipped' ? (
        <button type="button" className="btn" style={{ width: '100%' }} disabled={busy} onClick={() => setConfirm('received')}>{t('store.received')}</button>
      ) : null}
      {CANCELLABLE.includes(order.status) ? (
        <button type="button" className="btn o" style={{ width: '100%', marginTop: 8 }} disabled={busy} onClick={() => setConfirm('cancel')}>
          {t(order.status === 'cancelling' ? 'store.cancelAgain' : 'bk.order.cancel')}
        </button>
      ) : null}
      {returns.map((r) => (
        <div className="src" key={r.id} style={{ color: 'var(--ink)', gap: 10, flexWrap: 'wrap' }}>
          <span>
            <strong style={{ fontSize: 15 }}>{t(`store.return.${r.kind}`)} · {t(`store.return.status.${r.status}`)}</strong>
            {r.items.map(line => <small style={{ display: 'block', marginTop: 6, fontSize: 13 }} key={line.itemId}>
              {order.items.find(i => i.id === line.itemId)?.title} ×{line.quantity}
            </small>)}
            {r.replacementShopOrderId && <Link className="btn o sm" style={{ marginTop: 10 }} href={`/mall/orders/${r.replacementShopOrderId}`}>
              {locale === 'en' ? 'View replacement' : '查看换货订单'} →
            </Link>}
            {r.rejectReason ? ` · ${r.rejectReason}` : ''}
          </span>
          <span>
            {r.refundFen > 0 && r.status !== 'rejected' && r.status !== 'cancelled' ? <><b className="num" style={{ fontSize: 17 }}>{yuan(r.refundFen)}</b>
              {r.shippingRefundFen > 0 && <small style={{ display: 'block' }}>
                {locale === 'en' ? 'Includes shipping ' : '含运费 '}{yuan(r.shippingRefundFen)}
              </small>}</> : null}{' '}
            {r.status === 'requested' ? (
              <button type="button" className="btn sm o" disabled={busy} onClick={() => void run('POST', `shop/returns/${r.id}/cancel`, {}, isReturn)}>{t('store.return.withdraw')}</button>
            ) : null}
          </span>
        </div>
      ))}
      {windowOpen && item ? (
        <fieldset className="svc-form" disabled={busy || loading} style={{ margin: 0, padding: 0, border: 0, minWidth: 0, marginTop: 14 }}>
          <h2 style={{ fontSize: 16 }}>{t('store.return.title')}</h2>
          <p className="booking-note">{t('store.return.note')}</p>
          <label>
            {t('store.return.item')}
            <select value={item.id} onChange={(e) => { setItemId(e.target.value); setKind('return'); setQuantity(1); }}>
              {remaining.map((i) => (
                <option key={i.id} value={i.id}>{`${i.title} ${i.subtitle}`}</option>
              ))}
            </select>
          </label>
          <label>
            {t('store.return.qty')}
            <input type="number" min={1} max={item?.quantity ?? 1} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} />
          </label>
          <label>
            {t('store.return.kind')}
            <select value={kind} onChange={(e) => void chooseKind(e.target.value as 'return' | 'exchange')}>
              <option value="return">{t('store.return.return')}</option>
              <option value="exchange">{t('store.return.exchange')}</option>
            </select>
          </label>
          {kind === 'exchange' ? (
            <label>
              {t('store.return.exchangeFor')}
              <select value={exchangeId} onChange={(e) => setExchangeId(e.target.value)}>
                <option value="">—</option>
                {options.map((l) => (
                  <option key={l.id} value={l.id}>{`${l.sizeLabel || l.sku || t('store.oneSize')} · ${yuan(l.priceFen)}`}</option>
                ))}
              </select>
            </label>
          ) : null}
          {kind === 'exchange' && !loading && !error && !options.length &&
            <p role="status">{locale === 'en' ? 'No same-price replacement in stock.' : '暂无同价换货库存'}</p>}
          <label>
            {t('store.return.reason')}
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" className="btn o sm" disabled={busy || !Number.isInteger(quantity) || quantity < 1 || quantity > item.quantity || (kind === 'exchange' && !exchangeId)} onClick={() => void request()}>
            {t('store.return.submit')}
          </button>
        </fieldset>
      ) : null}
      {confirm ? (
        <ConfirmDialog
          open
          title={t(confirm === 'cancel' ? 'store.cancel.title' : 'store.received.title')}
          consequence={t(confirm === 'received' ? 'store.received.body' : order.status === 'awaiting_payment' ? 'store.cancel.unpaid' : 'store.cancel.body', { price: yuan(order.goodsFen + order.shippingFeeFen) })}
          danger={confirm === 'cancel'}
          busy={busy}
          onConfirm={() => void run('POST', `shop/orders/${order.id}/${confirm}`, {}, isShopOrder)}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </>
  );
}
