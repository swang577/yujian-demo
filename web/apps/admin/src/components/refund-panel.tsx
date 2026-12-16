'use client';

import type { Locale } from '@aiyundong/ui';
import { useState, type FormEvent } from 'react';
import { callApi } from '@/lib/auth-client';
import { describeAdminError } from '@/lib/console-errors';
import { isSessionEnded, type Described } from '@/lib/error-messages';
import { formatShanghai } from '@/lib/format';
import { formatFen } from '@/lib/money';
import type { AdminOrder, AdminOrderList } from '@/lib/views';
import { ActionForm } from './action-form';
import { goToLogin } from './confirm-dialog';

type Picked = { orderId: string; orderNo: string; lineId: string; title: string };

/** Finds the order by number or buyer phone and fills the refund form with the chosen line. */
export function RefundPanel({ locale }: { locale: Locale }) {
  const en = locale === 'en';
  const [term, setTerm] = useState('');
  const [searched, setSearched] = useState('');
  const [orders, setOrders] = useState<AdminOrder[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Described | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);

  async function load(search: string, after?: string) {
    setBusy(true);
    setError(null);
    const result = await callApi<AdminOrderList>({ method: 'POST', path: '/api/orders/search', body: { term: search, cursor: after ?? '' } });
    setBusy(false);
    if (!result.ok) {
      if (isSessionEnded(result.code)) return goToLogin(result.code);
      return setError(describeAdminError(result.code, locale));
    }
    setCursor(result.data.nextCursor);
    setOrders((current) => (after ? [...(current ?? []), ...result.data.items] : result.data.items));
  }

  function search(event: FormEvent) {
    event.preventDefault();
    const value = term.trim();
    if (!value || busy) return;
    setSearched(value);
    setOrders(null);
    setCursor(null);
    setPicked(null);
    void load(value);
  }

  return (
    <>
      {/* method="post": a submit before hydration must not put a phone number into the URL. */}
      <form className="filters" method="post" onSubmit={search} role="search">
        <div className="field">
          <label htmlFor="order-term">{en ? 'Order number or buyer mobile' : '订单号或买家手机号'}</label>
          <input id="order-term" value={term} autoComplete="off" onChange={(e) => setTerm(e.target.value)} />
        </div>
        <button type="submit" className="btn sm" disabled={busy}>
          {en ? 'Find order' : '查询订单'}
        </button>
      </form>
      <div aria-live="polite">
        {error ? (
          <div className="notice notice-err" role="alert">
            <b>{error.message}</b>
            {error.hint}
          </div>
        ) : null}
        {orders && orders.length === 0 ? <p className="empty">{en ? 'No matching order.' : '没有匹配的订单。'}</p> : null}
      </div>
      {orders && orders.length > 0 ? (
        <ul className="rows">
          {orders.map((order) => (
            <li key={order.id}>
              <div>
                <b>{order.orderNo}</b> <span className="tag">{en ? order.displayStatus.en : order.displayStatus.zh}</span>
                <div className="sub">
                  {formatShanghai(order.createdAt)} · {order.buyerPhoneMasked ?? '—'} · {en ? 'Payable' : '应付'} {formatFen(order.payableFen)}
                </div>
                {order.lines.map((line) => {
                  const selected = picked?.lineId === line.id;
                  return (
                    <div key={line.id} className="actions start">
                      <button
                        type="button"
                        className="btn o sm"
                        aria-pressed={selected}
                        onClick={() => setPicked({ orderId: order.id, orderNo: order.orderNo, lineId: line.id, title: line.title })}
                      >
                        {selected ? (en ? 'Selected' : '已选') : en ? 'Select' : '选择'}
                      </button>
                      <span>
                        {line.title} × {line.quantity} · {formatFen(line.lineTotalFen)}
                        {line.refundedFen > 0 ? ` · ${en ? 'refunded' : '已退'} ${formatFen(line.refundedFen)}` : ''}
                        {line.refundPendingFen > 0 ? ` · ${en ? 'refund pending' : '退款处理中'} ${formatFen(line.refundPendingFen)}` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {cursor ? (
        <p className="more">
          <button type="button" className="btn o sm" disabled={busy} onClick={() => void load(searched, cursor)}>
            {en ? 'Load more' : '加载更多'}
          </button>
        </p>
      ) : null}
      {picked ? (
        <p className="notice notice-info" role="status">
          {en ? 'Refunding' : '退款明细'}: {picked.orderNo} · {picked.title}
        </p>
      ) : null}
      {/* Remounted per pick so the amount and reason typed for one order never carry over to another. */}
      <ActionForm
        key={picked?.lineId ?? 'manual'}
        id="refund"
        locale={locale}
        context={picked ? { orderId: picked.orderId, lineId: picked.lineId } : {}}
        onDone={() => {
          if (searched) void load(searched);
        }}
      />
    </>
  );
}
