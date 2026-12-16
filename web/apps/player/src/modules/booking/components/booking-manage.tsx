'use client';

import { useClock } from '@/lib/use-clock';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { formatDateTime } from '@/lib/time';
import { canReschedule, CHECKIN_BEFORE_MS } from '../lib/logic';
import { qrMatrix } from '../lib/qr';
import { isBooking, isCheckInQr, type CourtBooking } from '../lib/types';
import { CancelBooking } from './cancel-booking';
import { Reschedule } from './reschedule';
import { SharePanel } from './share-panel';
import './booking.css';

export const QR_REFRESH_MS = 10 * 60 * 1000;
const CHECKIN_AFTER_MS = 15 * 60 * 1000;

export function QrSvg({ text, label }: { text: string; label: string }) {
  const matrix = qrMatrix(text);
  const size = matrix.length + 8;
  const path = matrix.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
  return (
    <svg className="booking-qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label}>
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** `path` is the QR endpoint of a court or lesson booking; `lateMs` how long after the start it stays valid. */
export function CheckInCode({ path, startAt, lateMs = CHECKIN_AFTER_MS }: { path: string; startAt: string; lateMs?: number }) {
  const { t, locale } = useI18n();
  const [payload, setPayload] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const now = useClock();
  const over = now > Date.parse(startAt) + lateMs;

  const load = useCallback(async () => {
    const res = await apiRequest('GET', path, undefined, { guard: isCheckInQr });
    if (res.ok) {
      setPayload(res.data.payload);
      setError(null);
    } else setError(res.error);
  }, [path]);

  useEffect(() => {
    if (over || Date.now() > Date.parse(startAt) + lateMs) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- The initial QR fetch updates state only after the request resolves.
    void load();
    const timer = window.setInterval(() => void load(), QR_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load, over, startAt, lateMs]);

  return (
    <div className="sec" id="code">
      <h2 style={{ fontSize: 17 }}>{t('bk.qr.title')}</h2>
      {over ? (
        <p className="booking-note">{t('bk.qr.over')}</p>
      ) : (
        <>
          {payload ? <QrSvg text={payload} label={t('bk.qr.alt')} /> : null}
          <FormError error={error} />
          <p className="booking-note">
            {t('bk.qr.hint')} {t('bk.qr.from', { time: formatDateTime(new Date(Date.parse(startAt) - CHECKIN_BEFORE_MS).toISOString(), locale) })}
          </p>
          <button type="button" className="btn sm o" style={{ marginTop: 10 }} onClick={() => void load()}>
            {t('bk.qr.refresh')}
          </button>
        </>
      )}
    </div>
  );
}

/** Right column of the order page for a court booking: check-in code and cancellation. */
export function BookingManage({ booking: initial }: { booking: CourtBooking }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [booking, setBooking] = useState(initial);
  const [done, setDone] = useState(false);
  const now = useClock();
  const upcoming = booking.status === 'confirmed' && now > 0 && now < Date.parse(booking.startAt);

  return (
    <>
      {booking.status === 'confirmed' ? <CheckInCode path={`court-booking/bookings/${booking.id}/check-in-qr`} startAt={booking.startAt} /> : null}
      <div className="sec" id="cancel">
        <div className="src">
          {t('bk.detail.booking')}
          <span style={{ color: 'var(--ink)' }}>{t(`bk.booking.${booking.status}`)}</span>
        </div>
        {done ? (
          <p className="booking-note" role="status">
            {t('bx.cancelled')}
          </p>
        ) : null}
        {booking.forfeitedAt ? <p className="booking-note">{t('bx.booking.forfeited')}</p> : null}
        {upcoming ? (
          <>
            {canReschedule(booking, now) && booking.slotIds?.length ? (
              <Reschedule
                kind="court"
                booking={booking}
                onDone={(next) => {
                  setBooking(next);
                  router.refresh();
                }}
              />
            ) : null}
            {booking.freeCancelUntil && now < Date.parse(booking.freeCancelUntil) ? (
              <p className="booking-note">{t('bk.detail.freeUntil', { time: formatDateTime(booking.freeCancelUntil, locale) })}</p>
            ) : null}
            <CancelBooking
              base={`court-booking/bookings/${booking.id}`}
              label={t('bk.detail.cancel')}
              guard={isBooking}
              onCancelled={(next) => {
                setBooking(next);
                setDone(next.status === 'cancelled');
                router.refresh();
              }}
            />
          </>
        ) : null}
      </div>
      {upcoming && !booking.transferred && (booking.payMethod === 'online' || booking.payMethod === 'member_card') ? <SharePanel booking={booking} /> : null}
    </>
  );
}
