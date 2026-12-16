'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { apiRequest } from '@/lib/client-api';
import { isBooking, isLessonBooking } from '../lib/types';

export const CONFIRM_POLL_MS = 1_500;
export const CONFIRM_POLL_LIMIT = 20;

type Props = { bookingId: string; initial: string | null; kind?: 'court' | 'lesson' };

/**
 * A booking turns `confirmed` asynchronously after payment, so it is polled. A lesson booking does
 * not exist until then: a 404 simply means "not yet".
 */
export function BookingConfirm({ bookingId, initial, kind = 'court' }: Props) {
  const { t } = useI18n();
  const [status, setStatus] = useState<string | null>(initial);
  const [attempt, setAttempt] = useState(0);
  const waiting = status === null || status === 'draft';
  const gaveUp = waiting && attempt >= CONFIRM_POLL_LIMIT;
  const lesson = kind === 'lesson';

  useEffect(() => {
    if (!waiting || gaveUp) return;
    const timer = window.setTimeout(async () => {
      const res = lesson
        ? await apiRequest('GET', `coaching/lesson-bookings/${bookingId}`, undefined, { guard: isLessonBooking })
        : await apiRequest('GET', `court-booking/bookings/${bookingId}`, undefined, { guard: isBooking });
      if (res.ok) setStatus(res.data.status);
      setAttempt((n) => n + 1);
    }, CONFIRM_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, gaveUp, attempt, bookingId, lesson]);

  const text = gaveUp
    ? t(lesson ? 'p4.lesson.slow' : 'bk.done.slow')
    : waiting
      ? t(lesson ? 'p4.lesson.confirming' : 'bk.done.confirming')
      : status === 'cancelled'
        ? t(lesson ? 'p4.lesson.lost' : 'bk.done.lost')
        : t(lesson ? 'p4.lesson.confirmed' : 'bk.done.confirmed');
  return (
    <p role="status" data-status={status ?? 'unknown'}>
      {text}
    </p>
  );
}
