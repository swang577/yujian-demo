'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import type { Guard } from '@/lib/api-result';
import { formatDateTime } from '@/lib/time';
import { yuan } from '../lib/logic';
import {
  isCourtBookingPage,
  isEnrolmentPage,
  isLessonBookingPage,
  type Enrolment,
  type MyCourtBooking,
  type MyLessonBooking,
  type Page,
} from '../lib/types';
import { EnrolmentRow } from './enrolment-row';

type Scope = 'upcoming' | 'past';

/** One backend list with its own cursor. */
function Paged<T>({ title, path, scope, initial, guard, render }: { title: string; path: string; scope: Scope; initial: Page<T>; guard: Guard<Page<T>>; render: (item: T, all: T[]) => ReactNode }) {
  const { t } = useI18n();
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function more() {
    if (!cursor || busy) return;
    setBusy(true);
    setError(null);
    const res = await apiRequest('GET', `${path}?scope=${scope}&limit=20&cursor=${encodeURIComponent(cursor)}`, undefined, { guard });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setItems((list) => [...list, ...res.data.items]);
    setCursor(res.data.nextCursor);
  }

  return (
    <section className="sec" aria-label={title}>
      <h2>{title}</h2>
      {items.length === 0 ? <p className="soft">{t('bx.mine.none')}</p> : items.map((item) => render(item, items))}
      <FormError error={error} />
      {cursor ? (
        <div className="booking-actions">
          <button type="button" className="btn o" disabled={busy} onClick={() => void more()}>
            {t('bx.mine.more')}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function BookingRow({ href, title, parts }: { href: string; title: string; parts: Array<string | null | undefined> }) {
  return (
    <Link className="svc-row" href={href}>
      <div>
        <b>{title}</b>
        <span>{parts.filter(Boolean).join(' · ')}</span>
      </div>
      <span aria-hidden="true">›</span>
    </Link>
  );
}

/** A list that was not loaded (module off, or the read failed) is left out; the page reports failures. */
export function MyBookings({ scope, court, lessons, classes }: { scope: Scope; court?: Page<MyCourtBooking>; lessons?: Page<MyLessonBooking>; classes?: Page<Enrolment> }) {
  const { t, locale } = useI18n();
  // a package booking was not charged money
  const paid = (b: MyCourtBooking | MyLessonBooking) => (typeof b.totalFen === 'number' && b.payMethod !== 'package' ? yuan(b.totalFen) : null);
  return (
    <>
      {court ? (
        <Paged
          key={`court-${scope}`}
          title={t('bx.mine.court')}
          path="court-booking/bookings"
          scope={scope}
          initial={court}
          guard={isCourtBookingPage}
          render={(b) => (
            <BookingRow
              key={b.id}
              href={`/bookings/court/${b.id}`}
              title={[b.pricingSnapshot?.locationName, b.pricingSnapshot?.resourceName].filter(Boolean).join(' ') || t('p4.kind.court')}
              parts={[formatDateTime(b.startAt, locale), t(`bk.booking.${b.status}`), paid(b)]}
            />
          )}
        />
      ) : null}
      {lessons ? (
        <Paged
          key={`lesson-${scope}`}
          title={t('bx.mine.lesson')}
          path="coaching/lesson-bookings"
          scope={scope}
          initial={lessons}
          guard={isLessonBookingPage}
          render={(b) => (
            <BookingRow
              key={b.id}
              href={`/bookings/lesson/${b.id}`}
              title={`${t(`p4.lesson.${b.lessonType}`)}${b.coachName ? ` · ${t('bx.mine.coach', { name: b.coachName })}` : ''}`}
              parts={[b.startAt ? formatDateTime(b.startAt, locale) : null, b.locationName, t(`p4.lesson.status.${b.status}`), paid(b)]}
            />
          )}
        />
      ) : null}
      {classes ? (
        <Paged
          key={`classes-${scope}`}
          title={t('bx.mine.classes')}
          path="classes/enrollments"
          scope={scope}
          initial={classes}
          guard={isEnrolmentPage}
          render={(e, all) => <EnrolmentRow key={e.enrollmentId} item={e} code={scope === 'upcoming'} madeUp={all.some((x) => x.makeupForEnrollmentId === e.enrollmentId)} />}
        />
      ) : null}
    </>
  );
}
