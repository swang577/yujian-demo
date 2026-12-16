import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { moduleOn } from '@/modules/register';
import { loadActiveMemberId, loadHouseholds, loadCapabilities } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { formatDate } from '@/lib/time';
import { BookingOrders } from '@/modules/booking/components/booking-orders';
import { loadLesson, loadOrders, loadPackages, renewOn401 } from '@/modules/booking/lib/data';
import { lessonBookingId } from '@/modules/booking/lib/logic';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('bk.orders.title');

export default async function OrdersPage() {
  const { t, locale } = await getI18n();
  const orders = renewOn401(await loadOrders(), '/orders');
  const [memberId, households, caps] = await Promise.all([loadActiveMemberId(), loadHouseholds(), loadCapabilities()]);
  const member = households.ok ? households.data.flatMap((h) => h.members).find((m) => m.id === memberId) : undefined;
  const packages = member ? await loadPackages(member.id) : null;
  const active = packages?.ok ? packages.data.packages.filter((p) => p.status === 'active') : [];

  // A cancelled lesson leaves its order "paid", so ask the lesson itself (newest few only).
  const paidLessons = orders.ok ? orders.data.items.filter((o) => o.status === 'paid' && lessonBookingId(o)).slice(0, 20) : [];
  const lessons = await Promise.all(paidLessons.map((o) => loadLesson(lessonBookingId(o)!)));
  const cancelled = paidLessons.filter((_, i) => lessons[i].ok && lessons[i].data.status === 'cancelled').map((o) => o.id);

  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/me">{t('tab.me')}</Link> / {t('bk.orders.title')}
      </div>
      <div className="sh">
        <div>
          <h1 className="booking-h">{t('bk.orders.title')}</h1>
          <p>{t('bk.orders.sub')}</p>
          {moduleOn(caps, 'shop') && <Link className="btn o sm" href="/mall/orders">
            {t('store.orders')} · {locale === 'en' ? 'Returns & exchanges' : '退换货'} →
          </Link>}
        </div>
      </div>
      {member && active.length ? (
        <div className="sec">
          <h2 style={{ fontSize: 17 }}>{t('bk.packages', { name: member.name })}</h2>
          {active.map((p) => (
            <div className="src" key={p.id}>
              {p.name}
              <span>{t('bk.packages.left', { n: p.sessionBalance, date: formatDate(p.expiresAt, locale) })}</span>
            </div>
          ))}
        </div>
      ) : null}
      {orders.ok ? <BookingOrders initial={orders.data} cancelled={cancelled} /> : <ServerError error={orders.error} />}
    </div>
  );
}
