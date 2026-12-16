import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { loadCapabilities } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { MyBookings } from '@/modules/booking/components/my-bookings';
import { loadEnrolments, loadMyCourtBookings, loadMyLessonBookings, renewOn401 } from '@/modules/booking/lib/data';
import { moduleOn } from '@/modules/register';
import '@/components/svc.css';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('bx.mine.title');

export default async function MyBookingsPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const [params, { t }, caps] = await Promise.all([searchParams, getI18n(), loadCapabilities()]);
  const scope = params.scope === 'past' ? 'past' : 'upcoming';
  const path = scope === 'past' ? '/bookings?scope=past' : '/bookings';
  const [court, lessons, classes] = await Promise.all([
    moduleOn(caps, 'court-booking') ? loadMyCourtBookings(scope) : null,
    moduleOn(caps, 'coaching') ? loadMyLessonBookings(scope) : null,
    moduleOn(caps, 'classes') ? loadEnrolments(scope) : null,
  ]);
  const results = [court, lessons, classes].filter((r) => r !== null);
  results.forEach((r) => renewOn401<unknown>(r, path));
  const failed = results.find((r) => !r.ok);
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <h1 className="booking-h">{t('bx.mine.title')}</h1>
      <nav className="tabs" aria-label={t('bx.mine.title')}>
        {(['upcoming', 'past'] as const).map((s) => (
          <Link key={s} href={s === 'past' ? '/bookings?scope=past' : '/bookings'} className={s === scope ? 'on' : undefined} aria-current={s === scope ? 'page' : undefined}>
            {t(`bx.mine.${s}`)}
          </Link>
        ))}
      </nav>
      {results.length === 0 ? <p className="soft">{t('bx.mine.off')}</p> : null}
      {failed && !failed.ok ? <ServerError error={failed.error} /> : null}
      <MyBookings scope={scope} court={court?.ok ? court.data : undefined} lessons={lessons?.ok ? lessons.data : undefined} classes={classes?.ok ? classes.data : undefined} />
    </div>
  );
}
