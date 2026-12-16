'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { newKey } from '@/lib/uuid';
import { yuan } from '@/modules/booking/lib/logic';
import { isAddress, isCart, isPreview, isShopOrder, type Address, type Cart, type PickupPoint, type Preview } from '../lib/types';

const FIELDS = ['recipientName', 'phone', 'province', 'city', 'district', 'detail'] as const;
const addressLine = (a: Address) => `${a.recipientName} ${a.phone} · ${a.province}${a.city}${a.district}${a.detail}`;

/** Cart lines, delivery choice and checkout. Every amount comes from the server's preview. */
export function ShopCart({ initial, addresses: saved, pickups }: { initial: Cart; addresses: Address[]; pickups: PickupPoint[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [cart, setCart] = useState(initial);
  const [addresses, setAddresses] = useState(saved);
  const [method, setMethod] = useState<'shipping' | 'pickup'>(pickups.length ? 'pickup' : 'shipping');
  const [addressId, setAddressId] = useState(saved.find((a) => a.isDefault)?.id ?? saved[0]?.id ?? '');
  const [pickupId, setPickupId] = useState(pickups[0]?.id ?? '');
  const [adding, setAdding] = useState(saved.length === 0);
  const [preview, setPreview] = useState<{ key: string; data: Preview } | null>(null);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [addressError, setAddressError] = useState<ApiError | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  const target = method === 'pickup' ? pickupId : addressId;
  const body = method === 'pickup' ? { method, pickupLocationId: pickupId } : { method, addressId };
  const signature = JSON.stringify([body, revision, cart.items.map((i) => [i.listingId, i.quantity])]);
  const usable = cart.items.length > 0 && cart.items.every((i) => i.available);

  useEffect(() => {
    if (!usable || !target) return;
    let live = true;
    void apiRequest('POST', 'shop/checkout/preview', JSON.parse(signature)[0], { guard: isPreview }).then((res) => {
      if (!live) return;
      if (res.ok) setPreview({ key: signature, data: res.data });
      else setError(res.error);
    });
    return () => {
      live = false;
    };
  }, [signature, usable, target]);

  const shown = preview?.key === signature ? preview.data : null;

  async function change(listingId: string, quantity: number) {
    setBusy(true);
    setError(null);
    const res = await apiRequest(quantity > 0 ? 'PUT' : 'DELETE', `shop/cart/items/${listingId}`, quantity > 0 ? { quantity } : undefined, { guard: isCart });
    setBusy(false);
    if (res.ok) { setPreview(null); setCart(res.data); refresh(n => n + 1); }
    else setError(res.error);
  }

  async function addAddress(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    const fields = Object.fromEntries(FIELDS.map((f) => [f, String(form.get(f) ?? '').trim()]));
    // The API takes mainland numbers in E.164 form.
    if (/^1\d{10}$/.test(fields.phone)) fields.phone = `+86${fields.phone}`;
    setAddressError(null);
    const res = await apiRequest('POST', 'shop/addresses', { ...fields, isDefault: addresses.length === 0 }, { guard: isAddress });
    setBusy(false);
    if (!res.ok) return setAddressError(res.error);
    setAddresses((list) => [...list, res.data]);
    setAddressId(res.data.id);
    setAdding(false);
  }

  async function removeAddress(id: string) {
    setBusy(true);
    const res = await apiRequest('DELETE', `shop/addresses/${id}`);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    const rest = addresses.filter((a) => a.id !== id);
    setAddresses(rest);
    setAddressId(rest[0]?.id ?? '');
  }

  async function checkout() {
    if (!shown || busy) return;
    setBusy(true);
    setError(null);
    const orderSignature = JSON.stringify([signature, shown.payableFen]);
    if (attempt.current?.signature !== orderSignature) attempt.current = { signature: orderSignature, key: newKey() };
    const res = await apiRequest('POST', 'shop/checkout', { ...body, expectedTotalFen: shown.payableFen }, { idempotencyKey: attempt.current.key, guard: isShopOrder });
    if (!res.ok) {
      if (res.error.code === 'PRICE_CHANGED' || res.error.code === 'VERSION_CONFLICT') {
        setPreview(null);
        const updated = await apiRequest('GET', 'shop/cart', undefined, { guard: isCart });
        if (updated.ok) {
          setCart(updated.data);
          refresh((n) => n + 1);
        } else {
          setBusy(false);
          return setError(updated.error);
        }
      }
      setBusy(false);
      return setError(res.error);
    }
    router.push(`/order/${res.data.orderId}`);
  }

  if (cart.items.length === 0) {
    return (
      <div className="sec" style={{ textAlign: 'center', padding: 40 }}>
        <p>{t('store.emptyCart')}</p>
        <Link href="/mall" className="btn">{t('store.browse')}</Link>
      </div>
    );
  }

  return (
    <div className="res">
      <div>
        <div className="sec">
          {cart.items.map((i) => (
            <div className="src" key={i.listingId}>
              <span style={{ color: 'var(--ink)' }}>
                {locale === 'en' ? i.nameEn : i.nameZh} {i.sizeLabel} · <span className="num">{yuan(i.unitPriceFen)}</span>
                {i.available ? null : <b> · {t('store.gone')}</b>}
              </span>
              <span>
                <button type="button" className="btn sm o" disabled={busy} aria-label={t('store.less')} onClick={() => void change(i.listingId, i.quantity - 1)}>−</button>{' '}
                <b className="num">{i.quantity}</b>{' '}
                <button type="button" className="btn sm o" disabled={busy} aria-label={t('store.more')} onClick={() => void change(i.listingId, i.quantity + 1)}>+</button>{' '}
                <button type="button" className="btn sm o" disabled={busy} onClick={() => void change(i.listingId, 0)}>{t('store.remove')}</button>
              </span>
            </div>
          ))}
        </div>
        <div className="sec">
          <h2 style={{ fontSize: 17 }}>{t('store.delivery')}</h2>
          <div className="chips" role="group" aria-label={t('store.delivery')}>
            {(['pickup', 'shipping'] as const).map((m) => (
              <button key={m} type="button" className={m === method ? 'on' : undefined} aria-pressed={m === method} disabled={busy} onClick={() => { if (method !== m) { setPreview(null); setMethod(m); setError(null); } }}>
                {t(`store.method.${m}`)}
              </button>
            ))}
          </div>
          {method === 'pickup' ? (
            pickups.length ? (
              <div className="svc-form">
                <label>
                  {t('store.pickupPoint')}
                  <select disabled={busy} value={pickupId} onChange={(e) => setPickupId(e.target.value)}>
                    {pickups.map((p) => (
                      <option key={p.id} value={p.id}>{`${p.name} · ${p.district}${p.addressLine}`}</option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <p className="booking-note">{t('store.noPickup')}</p>
            )
          ) : (
            <>
              {addresses.map((a) => (
                <div className="src" key={a.id}>
                  <label style={{ color: 'var(--ink)' }}>
                    <input type="radio" name="address" disabled={busy} checked={a.id === addressId} onChange={() => setAddressId(a.id)} /> {addressLine(a)}
                  </label>
                  <button type="button" className="btn sm o" disabled={busy} onClick={() => void removeAddress(a.id)}>{t('store.remove')}</button>
                </div>
              ))}
              {adding ? (
                <form className="svc-form" onSubmit={(e) => void addAddress(e)}>
                  {FIELDS.map((f) => (
                    <label key={f}>
                      {t(`store.addr.${f}`)}
                      <input name={f} required maxLength={f === 'detail' ? 120 : f === 'recipientName' ? 40 : 20} inputMode={f === 'phone' ? 'tel' : undefined} />
                    </label>
                  ))}
                  <FormError error={addressError} />
                  <button type="submit" className="btn o sm" disabled={busy}>{t('store.addr.save')}</button>
                </form>
              ) : (
                <button type="button" className="btn o sm" onClick={() => setAdding(true)}>{t('store.addr.add')}</button>
              )}
            </>
          )}
        </div>
      </div>
      <div>
        <div className="sec stick">
          <div className="src">
            {t('store.goods')}
            <span className="num">{yuan(shown?.goodsFen ?? cart.goodsFen)}</span>
          </div>
          <div className="src">
            {t('store.shippingFee')}
            <span className="num">{shown ? yuan(shown.shippingFeeFen) : '—'}</span>
          </div>
          <div className="src" style={{ fontWeight: 700, color: 'var(--ink)' }}>
            {t('bk.order.payable')}
            <span className="num" style={{ fontSize: 22, color: 'var(--brand)' }}>{shown ? yuan(shown.payableFen) : '—'}</span>
          </div>
          <FormError error={error} />
          {error && !shown && <button type="button" className="btn o sm" onClick={() => window.location.reload()}>
            {locale === 'en' ? 'Reload cart' : '刷新购物车'}
          </button>}
          <button type="button" className="btn" style={{ width: '100%', marginTop: 12 }} disabled={busy || !shown} aria-busy={busy || undefined} onClick={() => void checkout()}>
            {t('store.checkout')}
          </button>
          <p className="booking-note">{t('store.checkoutNote')}</p>
        </div>
      </div>
    </div>
  );
}
