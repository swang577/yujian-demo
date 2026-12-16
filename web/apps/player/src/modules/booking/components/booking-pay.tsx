'use client';

import { useClock } from '@/lib/use-clock';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ConfirmDialog, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { clock, isPaidStatus, orderKind, yuan } from '../lib/logic';
import { isOrder, isPaymentIntent, type Order } from '../lib/types';
import type { PaymentProvider } from '../lib/venue';
import './booking.css';

export const PAY_POLL_MS = 2_000;
export const PAY_POLL_LIMIT = 30;

/** The demo's payment card and fee panel, driven by the real order. */
export function BookingPay({
  order: initial,
  cashier,
  provider,
  again = '/court',
  children,
}: {
  order: Order;
  cashier: string | null;
  /** From server config; null when this deployment cannot take web payments. */
  provider: PaymentProvider | null;
  /** Where "choose again" goes after the order expired or was cancelled. */
  again?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [order, setOrder] = useState(initial);
  const [prepayId, setPrepayId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [confirming, setConfirming] = useState(false);
  const now = useClock(1_000);
  const attempts = useRef(0);

  const kind = orderKind(order);
  const court = kind === 'court';
  const entry = kind === 'event';
  const pending = order.status === 'pending_payment';
  const expiresAt = order.expiresAt ? Date.parse(order.expiresAt) : null;
  const expired = pending && expiresAt !== null && now > 0 && now >= expiresAt;


  const refresh = useCallback(async () => {
    const res = await apiRequest('GET', `orders/${initial.id}`, undefined, { guard: isOrder });
    if (!res.ok) return;
    setOrder(res.data);
    if (isPaidStatus(res.data.status)) router.replace(`/done/${res.data.id}`);
  }, [initial.id, router]);

  useEffect(() => {
    if (!prepayId || slow || !pending) return;
    const timer = window.setInterval(() => {
      attempts.current += 1;
      if (attempts.current >= PAY_POLL_LIMIT) setSlow(true);
      void refresh();
    }, PAY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [prepayId, slow, pending, refresh]);

  async function pay() {
    if (busy || !provider) return;
    setBusy(true);
    setError(null);
    // One payment intent per order: the order id is the key, so a reload replays the same intent.
    const res = await apiRequest('POST', `orders/${order.id}/payments`, { provider, clientType: 'web' }, { idempotencyKey: order.id, guard: isPaymentIntent });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      void refresh();
      return;
    }
    attempts.current = 0;
    setSlow(false);
    setPrepayId(res.data.clientPayload.prepayId);
  }

  async function cancel() {
    setBusy(true);
    setError(null);
    const res = await apiRequest('POST', `orders/${order.id}/cancel`, {}, { guard: isOrder });
    setBusy(false);
    setConfirming(false);
    if (res.ok) {
      setOrder(res.data);
      setPrepayId(null);
    } else {
      setError(res.error);
      void refresh();
    }
  }

  return (
    <div className="res">
      <div>
        {children}
        <div className="sec">
          <h2 style={{ fontSize: 17 }}>{t('bk.order.pay.title')}</h2>
          <div className="pms">
            <button type="button" className="on" aria-pressed="true">
              <b>{t('bk.order.pay.wx')}</b>
              <span>{t('bk.order.pay.wx.sub')}</span>
            </button>
            <button type="button" disabled>
              <b>{t('bk.order.pay.bal')}</b>
              <span>{t('landing.soon')}</span>
            </button>
            <button type="button" disabled>
              <b>{t('p4.pay.alipay')}</b>
              <span>{t('landing.soon')}</span>
            </button>
            <button type="button" disabled>
              <b>{t('bk.order.pay.card')}</b>
              <span>{t('landing.soon')}</span>
            </button>
          </div>
        </div>
      </div>
      <div>
        <div className="sec stick">
          <h2 style={{ fontSize: 18 }}>{t('bk.order.fee')}</h2>
          <div className="src">
            {t('bk.order.amount')}
            <span className="num">{yuan(order.totalFen)}</span>
          </div>
          {order.discountFen > 0 ? (
            <div className="src">
              {t('bk.order.discount')}
              <span className="num">{yuan(-order.discountFen)}</span>
            </div>
          ) : null}
          <div className="src">
            {t('bk.order.points')}
            <span>{t('landing.soon')}</span>
          </div>
          <div className="src" style={{ fontWeight: 700, color: 'var(--ink)' }}>
            {t('bk.order.payable')}
            <span className="num" style={{ fontSize: 24, color: 'var(--brand)' }}>
              {yuan(order.payableFen)}
            </span>
          </div>
          <FormError error={error} />
          {pending && !expired ? (
            <>
              {prepayId && cashier ? (
                <div role="status">
                  <p className="booking-note">{slow ? t('bk.order.slow') : t('bk.order.waiting')}</p>
                  <a className="btn" style={{ width: '100%', marginTop: 12 }} href={`${cashier}/pay/checkout/${encodeURIComponent(prepayId)}`} target="_blank" rel="noopener noreferrer">
                    {t('bk.order.cashier')}
                  </a>
                  <button
                    type="button"
                    className="btn o"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={() => {
                      attempts.current = 0;
                      setSlow(false);
                      void refresh();
                    }}
                  >
                    {t('bk.order.recheck')}
                  </button>
                </div>
              ) : (
                <button type="button" className="btn" style={{ width: '100%', marginTop: 12 }} disabled={busy || !cashier} aria-busy={busy || undefined} onClick={() => void pay()}>
                  {!cashier ? t('bk.order.pay.unavailable') : busy ? t('bk.order.pay.busy') : t('bk.order.pay', { price: yuan(order.payableFen) })}
                </button>
              )}
              <button type="button" className="btn o" style={{ width: '100%', marginTop: 8 }} disabled={busy} onClick={() => setConfirming(true)}>
                {t('bk.order.cancel')}
              </button>
              {expiresAt !== null && now > 0 ? <p className="booking-note">{t(court ? 'bk.order.left' : 'p4.order.left', { time: clock(expiresAt - now) })}</p> : null}
              {cashier ? <p style={{ fontSize: 12, color: 'var(--mute)', margin: '10px 0 0' }}>{t('bk.order.note')}</p> : null}
            </>
          ) : isPaidStatus(order.status) ? (
            <Link className="btn" style={{ width: '100%', marginTop: 12 }} href={`/done/${order.id}`}>
              {t('bk.done.title')}
            </Link>
          ) : (
            <div role="status">
              <p className="booking-note">{t(expired ? (court ? 'bk.order.expired' : entry ? 'ev.order.expired' : 'p4.order.expired') : 'bk.order.cancelled')}</p>
              <Link className="btn" style={{ width: '100%', marginTop: 12 }} href={again}>
                {t(court ? 'bk.order.again' : entry ? 'ev.order.again' : 'p4.order.again')}
              </Link>
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t('bk.order.cancel.title')}
        consequence={t(court ? 'bk.order.cancel.body' : entry ? 'ev.order.cancel.body' : 'p4.order.cancel.body')}
        confirmLabel={t('bk.order.cancel')}
        danger
        busy={busy}
        onConfirm={() => void cancel()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
