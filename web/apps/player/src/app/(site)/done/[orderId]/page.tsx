import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { loadMySignups } from '@/modules/events/lib/data';
import { statusView } from '@/modules/events/lib/games';
import { BookingConfirm } from '@/modules/booking/components/booking-confirm';
import { loadBooking, loadLesson, loadOrder, renewOn401 } from '@/modules/booking/lib/data';
import { courtBookingId, followUp, isPaidStatus, lessonBookingId, orderKind, yuan } from '@/modules/booking/lib/logic';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('bk.done.title');

export default async function DonePage({ params }: { params: Promise<{ orderId: string }> }) {
  const [{ orderId }, { t }] = await Promise.all([params, getI18n()]);
  const result = renewOn401(await loadOrder(orderId), `/done/${orderId}`);
  if (!result.ok) {
    if (result.status === 404 || result.status === 403) notFound();
    return (
      <div className="wrap">
        <ServerError error={result.error} />
      </div>
    );
  }
  const order = result.data;
  // Success is only ever shown for an order the backend says is paid.
  if (!isPaidStatus(order.status)) redirect(order.status === 'pending_payment' ? `/order/${order.id}` : `/orders/${order.id}`);
  const bookingId = courtBookingId(order);
  const booking = bookingId ? await loadBooking(bookingId) : null;
  const kind = orderKind(order);
  const next = followUp(order);
  const lessonId = lessonBookingId(order);
  const lesson = lessonId ? await loadLesson(lessonId) : null;
  // Paid does not prove the place: the entries' own status is shown (a place given up meanwhile is refunded).
  const signups = kind === 'event' ? await loadMySignups('upcoming') : null;
  const entries = signups?.ok ? signups.data.items.filter((e) => e.orderId === order.id) : [];

  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="steps3">
        <span>{t('bk.step.confirm')}</span>
        <i />
        <span>{t('bk.step.pay')}</span>
        <i />
        <span className="on">{t('bk.step.done')}</span>
      </div>
      <div className="sec donec">
        <div className="ok" aria-hidden="true">
          ✓
        </div>
        <h2>{t('bk.done.title')}</h2>
        <p>{t('bk.done.line', { title: order.lines[0]?.title ?? '', price: yuan(order.payableFen) })}</p>
        <p style={{ fontSize: 13, color: 'var(--mute)' }}>{t('bk.done.no', { no: order.orderNo })}</p>
        {bookingId ? <BookingConfirm bookingId={bookingId} initial={booking?.ok ? booking.data.status : null} /> : null}
        {lessonId ? <BookingConfirm bookingId={lessonId} kind="lesson" initial={lesson?.ok ? lesson.data.status : null} /> : null}
        {kind === 'package' ? <p role="status">{t('p4.pkg.bought')}</p> : null}
        {entries.map((entry) => (
          <p key={entry.entryId} role="status">
            {entry.event.title} · {entry.divisionName} · {t(statusView(entry.status, entry.cancelReason).key)}
          </p>
        ))}
      </div>
      <div className="two">
        {bookingId || lessonId ? (
          <div className="sec">
            <h2 style={{ fontSize: 17 }}>{t('bk.done.next')}</h2>
            {(bookingId ? [t('bk.done.next1'), t('bk.done.next2'), t('bk.done.next3')] : [t('p4.lesson.next1'), t('p4.lesson.next2'), t('p4.lesson.next3')]).map((text, i) => (
              <div className="src" key={text}>
                <span style={{ color: 'var(--ink)' }}>
                  <b className="num" style={{ color: '#0B7A5C', marginRight: 8 }}>
                    {i + 1}
                  </b>
                  {text}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="sec">
          <h2 style={{ fontSize: 17 }}>{t('bk.done.detail')}</h2>
          {order.lines.map((l) => (
            <div className="src" key={l.id}>
              {l.title}
              <span>{l.subtitle}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="booking-actions">
        {bookingId || lessonId ? (
          <Link className="btn" href={`/orders/${order.id}#code`}>
            {t('bk.done.code')}
          </Link>
        ) : null}
        {next ? (
          <Link className="btn" href={next.href}>
            {t(next.key)}
          </Link>
        ) : null}
        {kind === 'event' ? (
          <Link className="btn" href="/me/signups">
            {t('ev.toMine')}
          </Link>
        ) : null}
        {kind === 'package' ? (
          <Link className="btn" href="/services#packages">
            {t('p4.pkg.view')}
          </Link>
        ) : null}
        <Link className={bookingId || lessonId || next || kind === 'package' || kind === 'event' ? 'btn o' : 'btn'} href="/orders">
          {t('bk.done.orders')}
        </Link>
        <Link className="btn o" href="/">
          {t('bk.done.home')}
        </Link>
      </div>
    </div>
  );
}
