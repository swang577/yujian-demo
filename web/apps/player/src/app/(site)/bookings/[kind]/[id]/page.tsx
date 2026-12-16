import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { formatDateTime } from '@/lib/time';
import { LessonManage } from '@/modules/booking/components/booking-lesson';
import { BookingManage } from '@/modules/booking/components/booking-manage';
import { loadBooking, loadLesson, renewOn401 } from '@/modules/booking/lib/data';
import { yuan } from '@/modules/booking/lib/logic';
import '@/components/svc.css';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('bx.booking.title');

/** A booking that may have no order of its own: paid by card or package, or transferred. */
export default async function BookingPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const [{ kind, id }, { t, locale }] = await Promise.all([params, getI18n()]);
  if (kind !== 'court' && kind !== 'lesson') notFound();
  const path = `/bookings/${kind}/${id}`;
  const court = kind === 'court' ? renewOn401(await loadBooking(id), path) : null;
  const lesson = kind === 'lesson' ? renewOn401(await loadLesson(id), path) : null;
  const result = (court ?? lesson)!;
  if (!result.ok) {
    // A shared place is charged under the place's own id; the places list is where it lives.
    if (result.status === 404 && court) redirect('/court/share#mine');
    if (result.status === 404 || result.status === 403) notFound();
    return (
      <div className="wrap">
        <ServerError error={result.error} />
      </div>
    );
  }
  const booking = result.data;
  const when = booking.startAt ? `${formatDateTime(booking.startAt, locale)}${booking.endAt ? ` – ${formatDateTime(booking.endAt, locale)}` : ''}` : '';
  const snapshot = booking.pricingSnapshot;
  const rows: Array<[string, string]> = [
    ...(snapshot?.locationName ? [[t('bx.booking.court'), `${snapshot.locationName} ${snapshot.resourceName ?? ''}`] as [string, string]] : []),
    [t('bx.booking.time'), when],
    ...(booking.payMethod ? [[t('bx.booking.paidWith'), t(`bx.pay.${booking.payMethod}`)] as [string, string]] : []),
    ...(typeof booking.totalFen === 'number' && booking.payMethod !== 'package' ? [[t('bx.booking.amount'), yuan(booking.totalFen)] as [string, string]] : []),
  ];
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/bookings">{t('bx.mine.title')}</Link> / {t('bx.booking.title')}
      </div>
      <div className="res">
        <div>
          <div className="sec">
            <h1 className="booking-h">{t('bx.booking.title')}</h1>
            {rows.map(([k, v]) => (
              <div className="src" key={k}>
                {k}
                <span style={{ color: 'var(--ink)' }}>{v}</span>
              </div>
            ))}
            {booking.transferred ? <p className="booking-note">{t('bx.booking.transferred')}</p> : null}
          </div>
        </div>
        <div>
          {court?.ok ? <BookingManage booking={court.data} /> : null}
          {lesson?.ok ? <LessonManage booking={lesson.data} /> : null}
        </div>
      </div>
    </div>
  );
}
