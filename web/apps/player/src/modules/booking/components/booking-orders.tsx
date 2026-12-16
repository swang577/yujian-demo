'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Art } from '@/components/demo-icons';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { formatDateTime } from '@/lib/time';
import { orderKind, orderTab, orderTone, pendingRefundFen, yuan, type OrderTab } from '../lib/logic';
import { KIND_ICON } from './kind-icon';
import { isOrderPage, type Order, type OrderPage } from '../lib/types';
import './booking.css';

const TABS: OrderTab[] = ['all', 'use', 'run', 'done'];

/** Paid court orders say "awaiting use" on the line; every other state is the order's own. */
export function orderStateLabel(order: Order, locale: 'zh-CN' | 'en'): string {
  const status = (order.status === 'paid' && order.lines[0]?.displayStatus) || order.displayStatus;
  return locale === 'en' ? status.en : status.zh;
}

/** `cancelled` names paid orders whose lesson was cancelled afterwards. */
export function BookingOrders({ initial, cancelled = [] }: { initial: OrderPage; cancelled?: string[] }) {
  const { t, locale } = useI18n();
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [tab, setTab] = useState<OrderTab>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const within = (which: OrderTab) => items.filter((o) => which === 'all' || orderTab(o) === which);
  const shown = within(tab);

  async function more() {
    if (!cursor || busy) return;
    setBusy(true);
    setError(null);
    const res = await apiRequest('GET', `orders?limit=50&cursor=${encodeURIComponent(cursor)}`, undefined, { guard: isOrderPage });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setItems((list) => [...list, ...res.data.items]);
    setCursor(res.data.nextCursor);
  }

  return (
    <>
      <div className="tabs">
        {TABS.map((x) => (
          <button key={x} type="button" className={tab === x ? 'on' : undefined} aria-pressed={tab === x} onClick={() => setTab(x)}>
            {t(`bk.tab.${x}`)} {within(x).length}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <div className="sec" style={{ textAlign: 'center', padding: 40 }}>
          <p style={{ color: 'var(--soft)' }}>{t('bk.orders.empty')}</p>
          <Link className="btn" href="/court">
            {t('bk.orders.book')}
          </Link>
        </div>
      ) : (
        shown.map((o) => {
          const off = cancelled.includes(o.id);
          return <OrderCard key={o.id} order={o} cancelled={off} state={off ? t('p4.lesson.status.cancelled') : orderStateLabel(o, locale)} />;
        })
      )}
      <FormError error={error} />
      {cursor ? (
        <div className="booking-actions">
          <button type="button" className="btn o" disabled={busy} onClick={() => void more()}>
            {t('bk.orders.more')}
          </button>
        </div>
      ) : null}
    </>
  );
}

function OrderCard({ order, state, cancelled }: { order: Order; state: string; cancelled: boolean }) {
  const { t, locale } = useI18n();
  const line = order.lines[0];
  const kind = orderKind(order);
  const court = kind === 'court';
  const usable = court && order.status === 'paid';
  const lessonUsable = kind === 'lesson' && order.status === 'paid' && !cancelled;
  return (
    <div className="oc">
      <span className="si" style={{ background: court ? '#0B7A5C' : '#17324F' }}>
        <Art name={KIND_ICON[kind]} />
      </span>
      <Link href={`/orders/${order.id}`} className="ocm booking-ocm">
        <b>{line?.title ?? order.orderNo}</b>
        <span>{line?.subtitle}</span>
        <small>
          {formatDateTime(order.createdAt, locale)}
          {court ? ` · ${t('bk.sport.badminton')}` : kind === 'other' ? '' : ` · ${t(`p4.kind.${kind}`)}`}
        </small>
      </Link>
      <div className="ocr">
        <span className={`badge ${cancelled ? 'off' : orderTone(order.status)}`}>{state}</span>
        {pendingRefundFen(order) > 0 ? <span className="badge wn">{t('bx.refund.pending')}</span> : null}
        <b className="num">{yuan(order.payableFen)}</b>
        <span>
          {order.status === 'pending_payment' ? (
            <Link className="btn sm" href={`/order/${order.id}`}>
              {t('bk.act.pay')}
            </Link>
          ) : null}
          {usable ? (
            <>
              <Link className="btn sm o" href={`/orders/${order.id}#cancel`}>
                {t('bk.act.transfer')}
              </Link>
              <Link className="btn sm o" href={`/orders/${order.id}#cancel`}>
                {t('bk.act.cancel')}
              </Link>
              <Link className="btn sm o" href={`/orders/${order.id}#code`}>
                {t('bk.act.code')}
              </Link>
            </>
          ) : lessonUsable ? (
            <>
              <Link className="btn sm o" href={`/orders/${order.id}#cancel`}>
                {t('bk.act.cancel')}
              </Link>
              <Link className="btn sm o" href={`/orders/${order.id}#code`}>
                {t('bk.act.code')}
              </Link>
            </>
          ) : order.status !== 'pending_payment' ? (
            <Link className="btn sm o" href={`/orders/${order.id}`}>
              {t('bk.act.view')}
            </Link>
          ) : null}
        </span>
      </div>
    </div>
  );
}
