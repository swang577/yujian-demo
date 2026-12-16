import './svc.css';
import Link from 'next/link';
import { ServerError } from './server-error';
import { getI18n } from '@/lib/i18n/server';
import { EnrolmentRow } from '@/modules/booking/components/enrolment-row';
import { loadEnrolments } from '@/modules/booking/lib/data';

/** Upcoming class places of one member, with leave and make-up status. */
export async function MyClasses({ member }: { member: { id: string; name: string } }) {
  const { t } = await getI18n();
  const result = await loadEnrolments('upcoming', member.id);
  const items = result.ok ? result.data.items : [];
  return (
    <section className="sec" id="classes" aria-labelledby="classes-h">
      <h2 id="classes-h">{t('p4.my.title')}</h2>
      <p className="svc-note">{t('p4.my.for', { name: member.name })}</p>
      {!result.ok ? (
        <ServerError error={result.error} />
      ) : items.length === 0 ? (
        <p className="soft">
          {t('p4.my.empty')} <Link href="/services">{t('p4.my.browse')}</Link>
        </p>
      ) : (
        items.map((e) => <EnrolmentRow key={e.enrollmentId} item={e} code madeUp={items.some((x) => x.makeupForEnrollmentId === e.enrollmentId)} />)
      )}
      <p className="svc-note">{t('store.class.leave')}</p>
      <p className="svc-note">
        <Link href="/bookings">{t('bx.mine.title')} ›</Link>
      </p>
    </section>
  );
}
