'use client';

import { useClock } from '@/lib/use-clock';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { formatDateTime } from '@/lib/time';
import { isLessonBooking, type LessonBooking } from '../lib/types';
import { CheckInCode } from './booking-manage';
import { CancelBooking } from './cancel-booking';
import { canReschedule } from '../lib/logic';
import { Reschedule } from './reschedule';
import './booking.css';

/** Right column of a lesson order: check-in code and cancellation. */
export function LessonManage({ booking: initial }: { booking: LessonBooking }) {
  const { t, locale } = useI18n();
  const now = useClock();
  const router = useRouter();
  const [booking, setBooking] = useState(initial);
  const [done, setDone] = useState(false);
  const length = booking.startAt && booking.endAt ? Date.parse(booking.endAt) - Date.parse(booking.startAt) : 0;

  return (
    <>
      {booking.status === 'confirmed' && booking.startAt ? (
        // Valid until 15 minutes after the last slot ends.
        <CheckInCode path={`coaching/lesson-bookings/${booking.id}/check-in-qr`} startAt={booking.startAt} lateMs={length + 15 * 60 * 1000} />
      ) : null}
      <div className="sec" id="cancel">
        <div className="src">
          {t('bk.detail.booking')}
          <span style={{ color: 'var(--ink)' }}>{t(`p4.lesson.status.${booking.status}`)}</span>
        </div>
        {done ? (
          <p className="booking-note" role="status">{t('bx.cancelled')}</p>
        ) : null}
        {booking.forfeitedAt ? <p className="booking-note">{t('bx.booking.forfeited')}</p> : null}
        {booking.status === 'confirmed' && !(booking.startAt && Date.parse(booking.startAt) <= now) ? (
          <>
            {now > 0 && canReschedule(booking, now) && booking.slotIds?.length ? (
              <Reschedule
                kind="lesson"
                booking={booking}
                onDone={(next) => {
                  setBooking(next);
                  router.refresh();
                }}
              />
            ) : null}
            {booking.freeCancelUntil && now > 0 && now < Date.parse(booking.freeCancelUntil) ? (
              <p className="booking-note">{t('bk.detail.freeUntil', { time: formatDateTime(booking.freeCancelUntil, locale) })}</p>
            ) : null}
            <CancelBooking
              base={`coaching/lesson-bookings/${booking.id}`}
              label={t('p4.lesson.cancel')}
              guard={isLessonBooking}
              onCancelled={(next) => {
                setBooking(next);
                setDone(next.status === 'cancelled');
                router.refresh();
              }}
            />
          </>
        ) : null}
      </div>
    </>
  );
}
