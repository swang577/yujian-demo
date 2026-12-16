'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ConfirmDialog, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { formatDateTime } from '@/lib/time';
import { useClock } from '@/lib/use-clock';
import { newKey } from '@/lib/uuid';
import { yuan } from '../lib/logic';
import { isShare, type Listing, type OpenPlace, type Share } from '../lib/share';
import { isOrder } from '../lib/types';
import './booking.css';

type Props = { open: OpenPlace[]; listings: Listing[]; mine: Share[]; children: { id: string; name: string }[] };
type Ask = { title: string; body: string; run: () => Promise<void> };

/** Places to join, bookings to take over, and the places this account already holds. */
export function ShareBrowse({ open, listings, mine, children }: Props) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const now = useClock();
  const [method, setMethod] = useState<'online' | 'member_card'>('online');
  const [who, setWho] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const keys = useRef(new Map<string, string>());
  const late = (until: string) => now > 0 && now >= Date.parse(until);
  const when = (b: { startAt: string; locationName: string; resourceName: string }) => `${formatDateTime(b.startAt, locale)} · ${b.locationName} ${b.resourceName}`;

  /** The order for a held online place; the order page takes the payment. */
  async function toOrder(share: Share) {
    if (share.orderId) return router.push(`/order/${share.orderId}`);
    if (!share.orderLine) return router.refresh();
    const order = await apiRequest('POST', 'orders', { lines: [{ ...share.orderLine, quantity: 1 }] }, { idempotencyKey: share.id, guard: isOrder });
    if (!order.ok) return setError(order.error);
    router.push(`/order/${order.data.id}`);
  }

  async function take(path: string, body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const signature = JSON.stringify([path, body]);
    if (!keys.current.has(signature)) keys.current.set(signature, newKey());
    const res = await apiRequest('POST', path, body, { idempotencyKey: keys.current.get(signature), guard: isShare });
    setBusy(false);
    setAsk(null);
    if (!res.ok) {
      setError(res.error);
      // The price or the places changed: show what is true now.
      router.refresh();
      return;
    }
    keys.current.delete(signature);
    if (res.data.payMethod === 'online' && res.data.status === 'pending') return toOrder(res.data);
    router.refresh();
  }

  /** Every purchase is confirmed, naming the price and, past the free time, that it cannot be returned. */
  function confirm(path: string, price: number, until: string, body: Record<string, unknown>) {
    const closed = late(until);
    setAsk({
      title: t('bx.pool.confirm', { price: yuan(price) }),
      body: closed ? t('bx.pool.late', { price: yuan(price) }) : t('bx.pool.early', { time: formatDateTime(until, locale) }),
      run: () => take(path, closed ? { ...body, acknowledgeForfeit: true } : body),
    });
  }

  async function leave(share: Share, acknowledged: boolean) {
    setBusy(true);
    setError(null);
    const res = await apiRequest('POST', `court-booking/shares/${share.id}/leave`, acknowledged ? { acknowledgeForfeit: true } : {}, { guard: isShare });
    setBusy(false);
    setAsk(null);
    if (!res.ok) {
      // Already on its way to the organiser: name the loss and ask again.
      if (res.error.code === 'ACKNOWLEDGE_REQUIRED') return askLeave(share, true);
      return setError(res.error);
    }
    router.refresh();
  }

  function askLeave(share: Share, lose: boolean) {
    const price = yuan(share.amountFen);
    setAsk({
      title: t('bx.pool.leave.title'),
      body: share.status !== 'paid' ? t('bx.pool.leave.unpaid') : lose ? t('bx.pool.leave.lose', { price }) : t('bx.pool.leave.refund', { price }),
      run: () => leave(share, lose),
    });
  }

  const mineLive = mine.filter((s) => s.status === 'paid' || (s.status === 'pending' && s.expiresAt !== null && Date.parse(s.expiresAt) > now));

  return (
    <>
      <FormError error={error} />
      <div className="sec">
        <div className="chips" role="group" aria-label={t('bx.pay.title')}>
          {(['online', 'member_card'] as const).map((m) => (
            <button key={m} type="button" className={m === method ? 'on' : undefined} aria-pressed={m === method} onClick={() => setMethod(m)}>
              {t(`bx.pay.${m}`)}
            </button>
          ))}
        </div>
        {children.length ? (
          <div className="svc-form">
            <label>
              {t('bx.pool.who')}
              <select value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">{t('member.self')}</option>
                {children.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
      </div>
      <section className="sec">
        <h2 style={{ fontSize: 17 }}>{t('bk.legend.pin')}</h2>
        {open.length === 0 ? <p className="booking-note">{t('bx.pool.noOpen')}</p> : null}
        {open.map((b) => (
          <div className="src" key={b.bookingId}>
            <span>
              {when(b)} · {t('bx.pool.left', { n: b.placesLeft })}
            </span>
            <button
              type="button"
              className="btn sm"
              disabled={busy}
              onClick={() => confirm(`court-booking/bookings/${b.bookingId}/join`, b.shareFen, b.freeCancelUntil, { payMethod: method, expectedShareFen: b.shareFen, ...(who ? { memberId: who } : {}) })}
            >
              {t('bx.pool.join', { price: yuan(b.shareFen) })}
            </button>
          </div>
        ))}
      </section>
      <section className="sec">
        <h2 style={{ fontSize: 17 }}>{t('bk.legend.transfer')}</h2>
        {listings.length === 0 ? <p className="booking-note">{t('bx.pool.noListings')}</p> : null}
        {listings.map((b) => (
          <div className="src" key={b.bookingId}>
            <span>
              {when(b)} · <s className="num">{b.priceFen < b.originalFen ? yuan(b.originalFen) : ''}</s>
            </span>
            <button
              type="button"
              className="btn sm"
              disabled={busy}
              onClick={() => confirm(`court-booking/bookings/${b.bookingId}/listing/buy`, b.priceFen, b.freeCancelUntil, { payMethod: method, expectedPriceFen: b.priceFen })}
            >
              {t('bx.pool.buy', { price: yuan(b.priceFen) })}
            </button>
          </div>
        ))}
      </section>
      <section className="sec" id="mine">
        <h2 style={{ fontSize: 17 }}>{t('bx.pool.mine')}</h2>
        {mineLive.length === 0 ? <p className="booking-note">{t('bx.pool.noMine')}</p> : null}
        {mineLive.map((s) => (
          <div className="src" key={s.id}>
            <span>
              {when(s.booking)} · {t(`bx.pool.kind.${s.kind}`)} · <span className="num">{yuan(s.amountFen)}</span>
              {s.booking.status === 'cancelled' ? ` · ${t('bk.booking.cancelled')}` : ''}
            </span>
            <span>
              {s.status === 'pending' && s.payMethod === 'online' ? (
                <button type="button" className="btn sm" onClick={() => void toOrder(s)}>{t('bk.act.pay')}</button>
              ) : null}{' '}
              {s.kind === 'transfer' && s.status === 'paid' ? (
                <Link className="btn sm o" href={`/bookings/court/${s.booking.bookingId}`}>{t('bk.act.view')}</Link>
              ) : s.booking.status === 'confirmed' && Date.parse(s.booking.startAt) > now ? (
                <button type="button" className="btn sm o" disabled={busy} onClick={() => askLeave(s, s.status === 'paid' && late(s.booking.freeCancelUntil))}>
                  {t('bx.pool.leave')}
                </button>
              ) : null}
            </span>
          </div>
        ))}
      </section>
      {ask ? <ConfirmDialog open title={ask.title} consequence={ask.body} danger busy={busy} onConfirm={() => void ask.run()} onCancel={() => setAsk(null)} /> : null}
    </>
  );
}
