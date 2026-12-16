'use client';

import { useCallback, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { toggleLessonSlot } from '@/lib/lesson';
import { addDays, type Slot } from '@/lib/svc-types';
import { todayShanghai } from '@/lib/time';
import { toggleSlot, yuan, type Picked } from '../lib/logic';
import { isBooking, isCourtGrid, isLessonBooking, type CourtBooking, type CourtGrid, type LessonBooking } from '../lib/types';
import { useQuote } from '../lib/use-quote';

type Props =
  | { kind: 'court'; booking: CourtBooking; onDone: (b: CourtBooking) => void }
  | { kind: 'lesson'; booking: LessonBooking; onDone: (b: LessonBooking) => void };

/** Atomic slot swap on the same venue (court) or coach (lesson), with the same number of slots. */
export function Reschedule(props: Props) {
  const { t } = useI18n();
  const { kind, booking } = props;
  const count = booking.slotIds?.length ?? 0;
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => todayShanghai());
  const [grid, setGrid] = useState<CourtGrid | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [court, setCourt] = useState<Picked[]>([]);
  const [lesson, setLesson] = useState<Slot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState(false);
  const request = useRef(0);

  const locationId = kind === 'court' ? props.booking.locationId : undefined;
  const coachId = kind === 'lesson' ? props.booking.coachProfileId : undefined;
  const picked = kind === 'court' ? court.map((p) => p.slot) : lesson;
  const ready = picked.length === count && count > 0;
  // Court price depends on the time; a lesson of the same length keeps the price already paid.
  const { quote, error: quoteError, reload } = useQuote('court-booking/quote', kind === 'court' && ready && locationId ? { locationId, slotIds: picked.map((s) => s.id) } : null);
  const priceOk = kind === 'lesson' || (quote !== null && (booking.payMethod === 'member_card' || quote.totalFen === booking.totalFen));

  const load = useCallback(
    async (day: string) => {
      const ticket = ++request.current;
      setDate(day);
      setCourt([]);
      setLesson([]);
      setGrid(null);
      setSlots(null);
      setError(null);
      if (kind === 'court') {
        const res = await apiRequest('GET', `court-booking/venues/${locationId}/grid?date=${day}`, undefined, { guard: isCourtGrid });
        if (ticket !== request.current) return;
        if (res.ok) setGrid(res.data);
        else setError(res.error);
      } else {
        const res = await apiRequest<{ slots: Slot[] }>('GET', `coaching/coaches/${coachId}/slots?from=${day}&to=${day}`);
        if (ticket !== request.current) return;
        if (res.ok) setSlots(res.data.slots.filter((s) => s.status === 'free' || s.status === 'open'));
        else setError(res.error);
      }
    },
    [kind, locationId, coachId],
  );

  async function move() {
    if (!ready || !priceOk || busy) return;
    setBusy(true);
    setError(null);
    const body = { slotIds: picked.map((s) => s.id), ...(kind === 'court' && quote ? { expectedTotalFen: quote.totalFen } : {}) };
    const path = `${kind === 'court' ? 'court-booking/bookings' : 'coaching/lesson-bookings'}/${booking.id}/reschedule`;
    const res = await apiRequest('POST', path, body);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      if (res.error.code === 'PRICE_CHANGED') reload();
      return;
    }
    setOpen(false);
    setDone(true);
    if (props.kind === 'court' && isBooking(res.data)) props.onDone(res.data);
    if (props.kind === 'lesson' && isLessonBooking(res.data)) props.onDone(res.data);
  }

  if (!open) {
    return (
      <>
        {done ? <p className="booking-note" role="status">{t('bx.res.done')}</p> : null}
        <button
          type="button"
          className="btn o"
          style={{ width: '100%', marginTop: 8 }}
          onClick={() => {
            setOpen(true);
            setDone(false);
            void load(date);
          }}
        >
          {t('bx.res.open')}
        </button>
      </>
    );
  }

  const free = (id: string, label: string, on: boolean, tap: () => void) => (
    <button key={id} type="button" className={on ? 'on' : undefined} aria-pressed={on} onClick={tap}>
      {label}
    </button>
  );
  const courts = grid?.resources.map((c) => ({ ...c, slots: c.slots.filter((s) => s.status === 'free' && s.priceFen !== null && Date.parse(s.startAt) > Date.now()) })).filter((c) => c.slots.length > 0) ?? [];
  const empty = kind === 'court' ? grid !== null && courts.length === 0 : slots !== null && slots.length === 0;

  return (
    <div style={{ marginTop: 12 }}>
      <h3 style={{ fontSize: 15 }}>{t('bx.res.title')}</h3>
      <p className="booking-note">{t(kind === 'court' ? 'bx.res.pickCourt' : 'bx.res.pickLesson', { n: count })}</p>
      <label className="svc-form">
        {t('bx.res.date')}
        <input type="date" value={date} min={todayShanghai()} max={addDays(todayShanghai(), 13)} onChange={(e) => e.target.value && void load(e.target.value)} />
      </label>
      {courts.map((c) => (
        <div key={c.id}>
          <p className="booking-note">{c.name}</p>
          <div className="chips">
            {c.slots.map((s) =>
              free(s.id, `${s.displayLocal.start} ${yuan(s.priceFen ?? 0)}`, court.some((p) => p.slot.id === s.id), () =>
                setCourt((list) => toggleSlot(list, { courtId: c.id, courtName: c.name, slot: s }).slice(-count)),
              ),
            )}
          </div>
        </div>
      ))}
      {kind === 'lesson' && slots ? (
        <div className="chips">
          {slots.map((s) => free(s.id, `${s.displayLocal.start}-${s.displayLocal.end}`, lesson.some((p) => p.id === s.id), () => setLesson((list) => toggleLessonSlot(list, s, count))))}
        </div>
      ) : null}
      {empty ? <p className="booking-note">{t('bx.res.none')}</p> : null}
      {quote ? (
        <p className="booking-note" role="status">
          {t('bx.res.newPrice', { price: yuan(quote.totalFen) })} · {t(booking.payMethod === 'member_card' ? 'bx.res.diffCard' : 'bx.res.samePrice')}
        </p>
      ) : null}
      <FormError error={error ?? quoteError} />
      <button type="button" className="btn" style={{ width: '100%', marginTop: 8 }} disabled={!ready || !priceOk || busy} aria-busy={busy || undefined} onClick={() => void move()}>
        {t('bx.res.go')}
      </button>
      <button type="button" className="btn o" style={{ width: '100%', marginTop: 8 }} onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </button>
    </div>
  );
}
