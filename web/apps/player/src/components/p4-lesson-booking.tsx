'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useI18n } from './i18n-provider';
import { FormError } from './ui';
import { dayLabel } from './svc-slots';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { lengthAllowed, toggleLessonSlot } from '@/lib/lesson';
import { addDays, type Slot } from '@/lib/svc-types';
import { isLessonBooking, isOrder } from '@/modules/booking/lib/types';
import { yuan } from '@/modules/booking/lib/logic';
import { useQuote } from '@/modules/booking/lib/use-quote';
import type { PayMethod } from '@/modules/booking/lib/terms';
import { PayChoice } from '@/modules/booking/components/pay-choice';
import { newKey } from '@/lib/uuid';
import '@/modules/booking/components/booking.css';
import type { EnrolViewer } from './svc-enrol';

export type LessonType = 'private' | 'trial';

type Props = {
  coachId: string;
  multiples: number[];
  slots: Slot[];
  today: string;
  viewer: EnrolViewer;
  path: string;
  initialType: LessonType;
};

/** Seven-day strip over the coach's free slots; a selection becomes a hold, then an order. */
export function LessonBooking({ coachId, multiples, slots, today, viewer, path, initialType }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const byDay = (date: string) => slots.filter((s) => s.displayLocal.date === date);
  const [day, setDay] = useState(() => days.find((d) => byDay(d).length > 0) ?? days[0]);
  const [picked, setPicked] = useState<Slot[]>([]);
  const [type, setType] = useState<LessonType>(initialType);
  const [memberId, setMemberId] = useState(viewer.activeMemberId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const held = useRef<{ selection: string; holdId: string } | null>(null);
  const max = Math.max(1, ...multiples);
  const list = byDay(day);
  const ready = lengthAllowed(picked.length, multiples);
  const [method, setMethod] = useState<PayMethod>('online');
  const prepaidKey = useRef<{ signature: string; key: string } | null>(null);
  const [repriced, setRepriced] = useState(false);
  const { quote, error: quoteError, reload } = useQuote(
    'coaching/lesson-quote',
    ready && viewer.signedIn ? { coachProfileId: coachId, lessonType: type, slotIds: picked.map((s) => s.id), ...(memberId ? { memberId } : {}) } : null,
  );
  // A package or card that no longer covers the selection falls back to paying online.
  const chosen = quote?.payMethods.some((p) => p.payMethod === method && p.available) ? method : 'online';

  async function book() {
    if (!ready || busy || !quote) return;
    setBusy(true);
    setError(null);
    setRepriced(false);
    const slotIds = picked.map((s) => s.id);
    const selection = [type, memberId, ...slotIds].join(',');
    if (chosen !== 'online') {
      const signature = [selection, chosen, quote.totalFen].join('|');
      if (prepaidKey.current?.signature !== signature) prepaidKey.current = { signature, key: newKey() };
      const made = await apiRequest(
        'POST',
        'coaching/lesson-bookings',
        { coachProfileId: coachId, lessonType: type, slotIds, payMethod: chosen, expectedTotalFen: quote.totalFen, ...(memberId ? { memberId } : {}) },
        { idempotencyKey: prepaidKey.current.key, guard: isLessonBooking },
      );
      if (!made.ok) return failed(made.error);
      return router.push(`/bookings/lesson/${made.data.id}`);
    }
    if (held.current?.selection !== selection) {
      const hold = await apiRequest<{ holdId: string; totalFen?: number }>('POST', 'coaching/lesson-holds', {
        coachProfileId: coachId,
        lessonType: type,
        slotIds,
        slotMultiple: slotIds.length,
        ...(memberId ? { memberId } : {}),
      });
      if (!hold.ok) return failed(hold.error);
      held.current = { selection, holdId: hold.data.holdId };
      if (typeof hold.data.totalFen === 'number' && hold.data.totalFen !== quote.totalFen) return failed({ code: 'PRICE_CHANGED' });
    }
    const { holdId } = held.current;
    const order = await apiRequest('POST', 'orders', { lines: [{ type: 'lesson', refId: holdId, quantity: 1 }] }, { idempotencyKey: holdId, guard: isOrder });
    if (!order.ok) return failed(order.error);
    router.push(`/order/${order.data.id}`);
  }

  function failed(e: ApiError) {
    setError(e);
    setBusy(false);
    if (e.code === 'PRICE_CHANGED') {
      setRepriced(true);
      return reload();
    }
    // A network failure keeps the hold so a retry reuses it; anything else starts over.
    if (e.code !== 'NETWORK') {
      held.current = null;
      if (e.code === 'SLOT_UNAVAILABLE') {
        setPicked([]);
        router.refresh();
      }
    }
  }

  return (
    <div id="book">
      <div className="dstrip">
        {days.map((d) => (
          <button key={d} type="button" className={d === day ? 'on' : undefined} aria-pressed={d === day} onClick={() => setDay(d)}>
            <b>{dayLabel(t, d, today)}</b>
            <span>{byDay(d).length > 0 ? t('svc.coach.slotCount', { n: byDay(d).length }) : t('svc.coach.full')}</span>
          </button>
        ))}
      </div>
      {list.length > 0 ? (
        <>
          <p className="svc-note">{t('p4.lesson.pick', { n: max })}</p>
          <div className="chips">
            {list.map((s) => {
              const on = picked.some((p) => p.id === s.id);
              return (
                <button key={s.id} type="button" className={on ? 'on' : undefined} aria-pressed={on} onClick={() => { setPicked((cur) => toggleLessonSlot(cur, s, max)); setError(null); }}>
                  {`${s.displayLocal.start}-${s.displayLocal.end}`}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <p className="meta">{t('svc.coach.noSlots')}</p>
      )}
      <fieldset className="p4-field">
        <legend>{t('p4.lesson.type')}</legend>
        <div className="chips">
          {(['private', 'trial'] as const).map((k) => (
            <button key={k} type="button" className={type === k ? 'on' : undefined} aria-pressed={type === k} onClick={() => setType(k)}>
              {t(`p4.lesson.${k}`)}
            </button>
          ))}
        </div>
      </fieldset>
      {viewer.signedIn && viewer.members.length > 0 ? (
        <div className="svc-form svc-gap">
          <label>
            {t('p4.member')}
            <select value={memberId} onChange={(e) => setMemberId(e.target.value)}>
              <option value="">{t('p4.member.none')}</option>
              {viewer.members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      {picked.length > 0 ? (
        <p role="status">
          <b>{t('p4.lesson.picked', { time: `${dayLabel(t, picked[0].displayLocal.date, today)} ${picked[0].displayLocal.start}-${picked[picked.length - 1].displayLocal.end}` })}</b>
        </p>
      ) : null}
      {quote ? (
        <>
          <p>
            <b className="num">{yuan(quote.totalFen)}</b>
          </p>
          <PayChoice quote={quote} method={chosen} onChange={setMethod} />
        </>
      ) : null}
      {repriced && quote ? <p className="svc-note" role="status">{t('bx.priceChanged', { price: yuan(quote.totalFen) })}</p> : null}
      <FormError error={error ?? quoteError} />
      {viewer.signedIn ? (
        <button type="button" className="btn" disabled={!ready || busy || !quote || Boolean(quote.blockedReason)} aria-busy={busy || undefined} onClick={() => void book()}>
          {chosen === 'online' ? t('p4.lesson.go') : t('bk.book')}
        </button>
      ) : (
        <Link href={`/login?next=${encodeURIComponent(path)}`} className="btn">{t('p4.lesson.login')}</Link>
      )}
      <p className="svc-note">{t('p4.lesson.note')}</p>
    </div>
  );
}
