'use client';

import { useClock } from '@/lib/use-clock';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ErrorState, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { newKey } from '@/lib/uuid';
import { useQuote } from '../lib/use-quote';
import type { PayMethod } from '../lib/terms';
import { PayChoice } from './pay-choice';
import { addDays, dayLabel, rowStarts, toggleSlot, totalFen, yuan, type Picked } from '../lib/logic';
import { isBooking, isCourtGrid, isCourtHold, isOrder, type Court, type CourtGrid, type CourtSlot } from '../lib/types';
import './booking.css';

export type MineMap = Record<string, { orderId: string; paid: boolean }>;

type Props = {
  venue: { locationId: string; name: string; area: string };
  today: string;
  initialDate: string;
  initialGrid: CourtGrid | null;
  initialError: ApiError | null;
  mine: MineMap;
  /** 约球 is open: hosting a game is offered next to booking. */
  meetOn?: boolean;
};

export function BookingCourt({ venue, today, initialDate, initialGrid, initialError, mine, meetOn }: Props) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [date, setDate] = useState(initialDate);
  const [week, setWeek] = useState(() => Math.max(0, Math.floor((Date.parse(initialDate) - Date.parse(today)) / 86_400_000 / 7)));
  const [grid, setGrid] = useState<CourtGrid | null>(initialGrid);
  const [error, setError] = useState<ApiError | null>(initialError);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [bookError, setBookError] = useState<ApiError | null>(null);
  // "Now" only exists in the browser, so the first paint matches the server.
  const now = useClock();
  const request = useRef(0);
  const held = useRef<{ selection: string; holdId: string } | null>(null);
  const [method, setMethod] = useState<PayMethod>('online');
  const prepaidKey = useRef<{ signature: string; key: string } | null>(null);
  const [repriced, setRepriced] = useState(false);
  const slotIds = picked.map((p) => p.slot.id);
  const { quote, error: quoteError, reload } = useQuote('court-booking/quote', slotIds.length ? { locationId: venue.locationId, slotIds } : null);


  const load = useCallback(
    async (day: string) => {
      const ticket = ++request.current;
      setError(null);
      const res = await apiRequest('GET', `court-booking/venues/${venue.locationId}/grid?date=${day}`, undefined, { guard: isCourtGrid });
      if (ticket !== request.current) return;
      if (res.ok) setGrid(res.data);
      else {
        setGrid(null);
        setError(res.error);
      }
    },
    [venue.locationId],
  );

  const choose = (day: string) => {
    setDate(day);
    setPicked([]);
    setBookError(null);
    setGrid(null);
    window.history.replaceState(null, '', `/court?date=${day}`);
    void load(day);
  };

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, week * 7 + i)), [today, week]);
  const courts: Court[] = grid?.resources ?? [];
  const rows = grid ? rowStarts(grid) : [];
  const total = quote?.totalFen ?? totalFen(picked);
  const label = dayLabel(date, today, locale);

  async function book() {
    if (busy || !quote) return;
    setBusy(true);
    setBookError(null);
    setRepriced(false);
    const selection = slotIds.join(',');
    if (method !== 'online') {
      const signature = [selection, method, quote.totalFen].join('|');
      if (prepaidKey.current?.signature !== signature) prepaidKey.current = { signature, key: newKey() };
      const made = await apiRequest('POST', 'court-booking/bookings', { locationId: venue.locationId, slotIds, payMethod: method, expectedTotalFen: quote.totalFen }, { idempotencyKey: prepaidKey.current.key, guard: isBooking });
      if (!made.ok) return failed(made.error);
      return router.push(`/bookings/court/${made.data.id}`);
    }
    if (held.current?.selection !== selection) {
      const hold = await apiRequest('POST', 'court-booking/holds', { locationId: venue.locationId, slotIds }, { guard: isCourtHold });
      if (!hold.ok) return failed(hold.error);
      held.current = { selection, holdId: hold.data.holdId };
      // The hold carries the price the order will have. Never order at a price that was not shown.
      if (hold.data.totalFen !== quote.totalFen) return failed({ code: 'PRICE_CHANGED' });
    }
    const { holdId } = held.current;
    const order = await apiRequest('POST', 'orders', { lines: [{ type: 'court_booking', refId: holdId, quantity: 1 }] }, { idempotencyKey: holdId, guard: isOrder });
    if (!order.ok) return failed(order.error);
    router.push(`/order/${order.data.id}`);
  }

  function failed(e: ApiError) {
    setBookError(e);
    setBusy(false);
    // A new price keeps the selection: show it and let the buyer decide again.
    if (e.code === 'PRICE_CHANGED') {
      setRepriced(true);
      reload();
      void load(date);
      return;
    }
    // A network failure keeps the hold so a retry reuses it; anything else starts over.
    if (e.code !== 'NETWORK') {
      held.current = null;
      setPicked([]);
      void load(date);
    }
  }

  function cell(court: Court, start: string) {
    const slot: CourtSlot | undefined = court.slots.find((s) => s.displayLocal.start === start);
    if (!slot) return null;
    const name = (state: string) => t('bk.cell.label', { court: court.name, time: start, state });
    const own = mine[slot.id];
    if (own) {
      return (
        <Link className="cs m" href={`/orders/${own.orderId}`} aria-label={name(t('bk.legend.mine'))}>
          {t('bk.legend.mine')}
        </Link>
      );
    }
    if (slot.status !== 'free' || slot.priceFen === null) return <span className="cs b">{slot.priceFen === null && slot.status === 'free' ? '—' : t('bk.legend.taken')}</span>;
    if (now > 0 && Date.parse(slot.startAt) <= now) return <span className="cs b">{t('bk.cell.past')}</span>;
    const on = picked.some((p) => p.slot.id === slot.id);
    return (
      <button
        type="button"
        className={`cs f${on ? ' on' : ''}`}
        aria-pressed={on}
        aria-label={name(yuan(slot.priceFen))}
        disabled={busy}
        onClick={() => {
          setBookError(null);
          setRepriced(false);
          setMethod('online');
          setPicked((list) => toggleSlot(list, { courtId: court.id, courtName: court.name, slot }));
        }}
      >
        {yuan(slot.priceFen)}
      </button>
    );
  }

  const count = courts.length;
  return (
    <>
      <div className="vtabs">
        <button type="button" className="on">
          <b>{venue.name}</b>
          <span>
            {venue.area}
            {count ? ` · ${t('bk.court.count', { n: count })}` : ''}
          </span>
        </button>
        <Link href="/venue" className="lk2">
          {t('bk.venue.link')}
        </Link>
      </div>
      <div className="booking-week">
        <button type="button" className="btn sm o" disabled={week === 0} onClick={() => setWeek(week - 1)}>
          {t('bk.days.prev')}
        </button>
        <button type="button" className="btn sm o" disabled={week >= 7} onClick={() => setWeek(week + 1)}>
          {t('bk.days.next')}
        </button>
      </div>
      <div className="dstrip">
        {days.map((day) => {
          const d = dayLabel(day, today, locale);
          return (
            <button key={day} type="button" className={day === date ? 'on' : undefined} aria-pressed={day === date} onClick={() => choose(day)}>
              <b>{d.name}</b>
              <span>{d.md}</span>
            </button>
          );
        })}
      </div>
      <div className="res">
        <div className="sec" style={{ margin: 0 }}>
          <div className="legend">
            <span>
              <i className="cs f" />
              {t('bk.legend.free')}
            </span>
            <span>
              <i className="cs b" />
              {t('bk.legend.taken')}
            </span>
            <span>
              <i className="cs m" />
              {t('bk.legend.mine')}
            </span>
            <span style={{ marginLeft: 'auto', color: 'var(--mute)' }}>{t('bk.legend.peak')}</span>
          </div>
          {error ? <ErrorState error={error} onRetry={() => void load(date)} /> : null}
          {!error && !grid ? <p role="status">{t('bk.grid.loading')}</p> : null}
          {grid && rows.length === 0 ? <p className="tip">{t('bk.grid.empty')}</p> : null}
          {grid && rows.length > 0 ? (
            <div className="cgrid-w">
              <table className="cgrid">
                <thead>
                  <tr>
                    <th />
                    {courts.map((c) => (
                      <th key={c.id} scope="col">
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((start) => (
                    <tr key={start}>
                      <th scope="row">{start}</th>
                      {courts.map((c) => (
                        <td key={c.id}>{cell(c, start)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
        <div className="sec stick">
          <h2 style={{ fontSize: 18 }}>{venue.name}</h2>
          <p style={{ color: 'var(--soft)', fontSize: 13, margin: '-6px 0 12px' }}>
            {label.name} {label.md}
          </p>
          <FormError error={bookError} />
          {repriced && quote ? <p className="booking-note" role="status">{t('bx.priceChanged', { price: yuan(quote.totalFen) })}</p> : null}
          {picked.length ? (
            <>
              {picked.map((p) => (
                <div className="src" key={p.slot.id}>
                  {p.courtName} · {p.slot.displayLocal.start}–{p.slot.displayLocal.end}
                  <span className="num">{yuan(p.slot.priceFen ?? 0)}</span>
                </div>
              ))}
              <div className="src" style={{ fontWeight: 700, color: 'var(--ink)' }}>
                {t('bk.total')}
                <span className="num" style={{ fontSize: 20, color: 'var(--brand)' }}>
                  {yuan(total)}
                </span>
              </div>
              <p style={{ fontSize: 13, color: 'var(--soft)', margin: '6px 0 12px' }}>{t('bk.aa', { price: yuan(Math.ceil(total / 4)) })}</p>
              {quote ? <PayChoice quote={quote} method={method} onChange={setMethod} /> : null}
              {quoteError ? <ErrorState error={quoteError} onRetry={reload} /> : null}
              {!quote && !quoteError ? <p className="booking-note" role="status">{t('bx.quoting')}</p> : null}
              <button type="button" className="btn" style={{ width: '100%' }} disabled={busy || !quote || Boolean(quote.blockedReason) || !quote.payMethods.some((p) => p.payMethod === method && p.available)} aria-busy={busy || undefined} onClick={() => void book()}>
                {busy ? t('bk.book.busy') : t('bk.book')}
              </button>
              {meetOn ? null : (
                <button type="button" className="btn o" style={{ width: '100%', marginTop: 8 }} disabled>
                  {t('bk.meet')}
                </button>
              )}
            </>
          ) : (
            <p style={{ color: 'var(--soft)', fontSize: 14, margin: '0 0 12px' }}>{t('bk.pick.hint')}</p>
          )}
          {/* hosting a game books nothing, so it is offered on its own, not as part of the booking */}
          {meetOn ? (
            <Link className="btn o" style={{ width: '100%', marginTop: 8 }} href="/meet/new">
              {t('games.new')}
            </Link>
          ) : null}
          <div className="src" style={{ marginTop: 12 }}>
            {t('bk.rule.cancel')}
            <span>{t('bk.rule.cancel.value')}</span>
          </div>
          <div className="src">
            {t('bk.rule.hold')}
            <span>{t('bk.rule.hold.value')}</span>
          </div>
          <div className="src">
            {t('bk.rule.transfer')}
            <Link href="/court/share">{t('bx.pool.title')}</Link>
          </div>
        </div>
      </div>
    </>
  );
}
