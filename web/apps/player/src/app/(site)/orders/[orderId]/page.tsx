import { requestTime } from '@/lib/request-time';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Art } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { formatDateTime } from '@/lib/time';
import { BookingManage } from '@/modules/booking/components/booking-manage';
import { loadBooking, loadLesson, loadOrder, renewOn401 } from '@/modules/booking/lib/data';
import { courtBookingId, followUp, lessonBookingId, lineMeta, orderKind, pendingRefundFen, yuan } from '@/modules/booking/lib/logic';
import { LessonManage } from '@/modules/booking/components/booking-lesson';
import { KIND_ICON } from '@/modules/booking/components/kind-icon';
import { bookingVenue } from '@/modules/booking/lib/venue';
import { SvcReviewForm } from '@/components/svc-reviews';
import { serverGet } from '@/lib/server-fetch';
import '@/components/svc.css';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('bk.detail.crumb');

export default async function OrderDetailPage({ params }: { params: Promise<{ orderId: string }> }) {
  const [{ orderId }, { t, locale }] = await Promise.all([params, getI18n()]);
  const result = renewOn401(await loadOrder(orderId), `/orders/${orderId}`);
  if (!result.ok) {
    if (result.status === 404 || result.status === 403) notFound();
    return (
      <div className="wrap">
        <ServerError error={result.error} />
      </div>
    );
  }
  const order = result.data;
  const first = order.lines[0];
  const bookingId = courtBookingId(order);
  const booking = bookingId ? await loadBooking(bookingId) : null;
  const kind = orderKind(order);
  const lessonId = lessonBookingId(order);
  const next = followUp(order);
  // The lesson booking only exists once the order is paid.
  const lesson = lessonId && order.status !== 'pending_payment' && order.status !== 'cancelled' ? await loadLesson(lessonId) : null;
  const coachId = lineMeta(order, 'coachProfileId');
  const coachRead = coachId ? await serverGet<{ sportId: string }>(`coaching/coaches/${coachId}`, undefined, { auth: false }) : null;
  const coachSport = coachRead?.ok ? coachRead.data.sportId : null;
  // A review is offered once the visit has happened.
  const happened = (status: string, start: string | null) => status === 'checked_in' || (status === 'confirmed' && start !== null && Date.parse(start) < requestTime());
  const attended = booking?.ok && happened(booking.data.status, booking.data.startAt) ? booking.data : null;
  const taught = lesson?.ok && happened(lesson.data.status, lesson.data.startAt) ? lesson.data : null;
  const refunded = order.lines.reduce((sum, l) => sum + l.refundedFen, 0);
  const pending = pendingRefundFen(order);
  const state = (order.status === 'paid' && first?.displayStatus) || order.displayStatus;
  const rows: Array<[string, string]> = [
    ...order.lines.map((l): [string, string] => [l.title, l.subtitle ?? '']),
    // The order stays "paid" after a lesson is cancelled, so its own label would mislead.
    [t('bk.detail.status'), lesson?.ok && lesson.data.status === 'cancelled' ? t('p4.lesson.status.cancelled') : locale === 'en' ? state.en : state.zh],
    [t('bk.detail.no'), order.orderNo],
    [t('bk.detail.created'), formatDateTime(order.createdAt, locale)],
    ...(order.paidAt ? [[t('bk.detail.paid'), formatDateTime(order.paidAt, locale)] as [string, string]] : []),
    [t('bk.order.payable'), yuan(order.payableFen)],
    ...(refunded > 0 ? [[t('bk.detail.refunded'), yuan(refunded)] as [string, string]] : []),
    ...(pending > 0 ? [[t('bx.refund.pending'), yuan(pending)] as [string, string]] : []),
  ];
  // A draft belongs to the payment step, not to "manage".
  const manage = booking?.ok && booking.data.status !== 'draft' ? booking.data : null;

  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/orders">{t('bk.orders.title')}</Link> / {t('bk.detail.crumb')}
      </div>
      <div className="res">
        <div>
          <div className="sec">
            <div className="ohd">
              <span className="si" style={{ background: bookingId ? '#0B7A5C' : '#17324F' }}>
                <Art name={KIND_ICON[kind]} />
              </span>
              <div>
                <b>{first?.title}</b>
                {bookingId ? <span>{t('bk.sport.badminton')}</span> : kind === 'other' || kind === 'court' ? null : <span>{t(`p4.kind.${kind}`)}</span>}
              </div>
            </div>
            {rows.map(([k, v], i) => (
              <div className="src" key={`${k}-${i}`}>
                {k}
                <span style={{ color: 'var(--ink)' }}>{v}</span>
              </div>
            ))}
            {pending > 0 ? <p className="booking-note">{t('bx.refund.pendingNote')}</p> : null}
            {order.status === 'pending_payment' ? (
              <Link className="btn" style={{ marginTop: 12 }} href={`/order/${order.id}`}>
                {t('bk.act.pay')}
              </Link>
            ) : null}
          </div>
        </div>
        <div>
          {manage ? <BookingManage booking={manage} /> : null}
          {booking && !booking.ok ? <ServerError error={booking.error} /> : null}
          {next ? (
            <div className="sec">
              <Link className="btn" style={{ width: '100%' }} href={next.href}>
                {t(next.key)}
              </Link>
            </div>
          ) : null}
          {kind === 'event' ? (
            <div className="sec">
              <Link className="btn" style={{ width: '100%' }} href="/me/signups">
                {t('ev.toMine')}
              </Link>
            </div>
          ) : null}
          {lesson?.ok ? <LessonManage booking={lesson.data} /> : null}
          {lesson && !lesson.ok && lesson.status !== 404 ? <ServerError error={lesson.error} /> : null}
          {kind === 'package' && order.status !== 'pending_payment' && order.status !== 'cancelled' ? (
            <div className="sec">
              <Link className="btn" style={{ width: '100%' }} href="/services#packages">
                {t('p4.pkg.view')}
              </Link>
            </div>
          ) : null}
          {attended ? (
            <div className="sec svc-flex">
              <b>{t('p4.order.review')}</b>
              <SvcReviewForm targetType="venue_location" targetId={bookingVenue().locationId} sportId="badminton" signedIn path={`/orders/${order.id}`} bookingId={attended.id} />
            </div>
          ) : null}
          {taught && coachId ? (
            <div className="sec svc-flex">
              <b>{t('p4.order.review')}</b>
              <SvcReviewForm targetType="coach" targetId={coachId} sportId={coachSport ?? 'badminton'} signedIn path={`/orders/${order.id}`} bookingId={taught.id} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
