import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Art } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { BookingPay } from '@/modules/booking/components/booking-pay';
import { loadOrder, renewOn401 } from '@/modules/booking/lib/data';
import { KIND_ICON } from '@/modules/booking/components/kind-icon';
import { lineMeta, orderKind, yuan } from '@/modules/booking/lib/logic';
import { mockCashierUrl, paymentProvider } from '@/modules/booking/lib/venue';

export const generateMetadata = pageTitle('bk.order.crumb');

export default async function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const [{ orderId }, { t }] = await Promise.all([params, getI18n()]);
  const result = renewOn401(await loadOrder(orderId), `/order/${orderId}`);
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
  const kind = orderKind(order);
  const court = kind === 'court';
  const coachId = lineMeta(order, 'coachProfileId');
  const eventId = lineMeta(order, 'eventId');
  const type = first?.lineType ?? '';
  const again = type.startsWith('court_s') || type.startsWith('court_t') ? '/court/share' : type.startsWith('shop_') ? '/mall/orders' : type === 'stringing' ? '/stringing' : court ? '/court' : kind === 'event' && eventId ? `/events/${eventId}` : kind === 'lesson' && coachId ? `/services/coaches/${coachId}#book` : '/services';

  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('bk.order.crumb')}
      </div>
      <div className="steps3">
        <span className="on">{t('bk.step.confirm')}</span>
        <i />
        <span>{t('bk.step.pay')}</span>
        <i />
        <span>{t('bk.step.done')}</span>
      </div>
      <BookingPay order={order} cashier={mockCashierUrl()} provider={paymentProvider()} again={again}>
        <div className="sec">
          <div className="ohd">
            <span className="si" style={{ background: court ? '#0B7A5C' : '#17324F' }}>
              <Art name={KIND_ICON[kind]} />
            </span>
            <div>
              <b>{first?.title}</b>
              {court ? <span>{t('bk.sport.badminton')}</span> : kind === 'other' ? null : <span>{t(`p4.kind.${kind}`)}</span>}
            </div>
          </div>
          {order.lines.map((l) => (
            <div className="src" key={l.id}>
              {court ? t('bk.order.date') : l.title}
              <span style={{ color: 'var(--ink)' }}>{l.subtitle}</span>
            </div>
          ))}
          {court ? (
            <div className="src">
              {t('bk.order.people')}
              <span style={{ color: 'var(--ink)' }}>{t('bk.order.people.value', { price: yuan(Math.ceil(order.payableFen / 4)) })}</span>
            </div>
          ) : null}
        </div>
      </BookingPay>
    </div>
  );
}
