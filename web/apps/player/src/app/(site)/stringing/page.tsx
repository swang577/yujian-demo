import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { loadCapabilities, loadHouseholds } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { formatDateTime } from '@/lib/time';
import { renewOn401 } from '@/modules/booking/lib/data';
import { yuan } from '@/modules/booking/lib/logic';
import { moduleOn } from '@/modules/register';
import { StringingForm } from '@/modules/stringing/components/order-form';
import { isJobs, isVenueDetail, isVenues } from '@/modules/stringing/lib/types';
import '@/components/svc.css';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('store.str.title');

export default async function StringingPage({ searchParams }: { searchParams: Promise<{ venue?: string }> }) {
  const [{ t, locale }, { venue: wanted }] = await Promise.all([getI18n(), searchParams]);
  const jobs = renewOn401(await serverGet('stringing/orders?limit=30', isJobs), '/stringing');
  const [venues, households, caps] = await Promise.all([serverGet('stringing/venues', isVenues, { auth: false }), loadHouseholds(), loadCapabilities()]);
  const open = venues.ok ? venues.data.items.filter((v) => !v.suspended) : [];
  const chosen = open.find((v) => v.locationId === wanted) ?? open[0];
  const detail = chosen ? await serverGet(`stringing/venues/${chosen.locationId}`, isVenueDetail, { auth: false }) : null;
  const members = households.ok ? households.data.flatMap((h) => h.members).filter((m) => m.who !== 'self' && m.status === 'active') : [];

  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('store.str.title')}
      </div>
      <div className="sh discovery-head" data-photo="equipment">
        <div><h1 className="booking-h" style={{ color: 'white' }}>{t('store.str.title')}</h1>
          <p className="booking-note">{t('store.str.sub')}</p></div>
      </div>
      {!moduleOn(caps, 'stringing') ? (
        <p className="tip">{t('store.str.none')}</p>
      ) : (
        <div className="res">
          <div className="sec">
            <h2 style={{ fontSize: 17 }}>{t('store.str.new')}</h2>
            {!venues.ok ? <ServerError error={venues.error} /> : null}
            {venues.ok && open.length === 0 ? <p className="tip">{t('store.str.none')}</p> : null}
            {open.length > 1 ? (
              <div className="chips">
                {open.map((v) => (
                  <Link key={v.locationId} href={`/stringing?venue=${v.locationId}`} className={v === chosen ? 'on' : undefined}>{v.locationName}</Link>
                ))}
              </div>
            ) : chosen ? (
              <p><b>{chosen.locationName}</b></p>
            ) : null}
            {chosen?.note ? <p className="booking-note">{chosen.note}</p> : null}
            {detail?.ok ? <StringingForm key={detail.data.locationId} venue={detail.data} members={members.map((m) => ({ id: m.id, name: m.name }))} /> : null}
            {detail && !detail.ok ? <ServerError error={detail.error} /> : null}
          </div>
          <div className="sec">
            <h2 style={{ fontSize: 17 }}>{t('store.str.mine')}</h2>
            {!jobs.ok ? <ServerError error={jobs.error} /> : null}
            {jobs.ok && jobs.data.items.length === 0 ? <p className="booking-note">{t('store.str.noJobs')}</p> : null}
            {jobs.ok
              ? jobs.data.items.map((j) => (
                  <Link className="src" key={j.id} href={`/stringing/${j.id}`}>
                    <span style={{ color: 'var(--ink)' }}>
                      {j.racketDescription} · {j.stringName}
                      <br />
                      {formatDateTime(j.createdAt, locale)}
                    </span>
                    <span>
                      {t(`store.str.status.${j.status}`)} · <b className="num">{yuan(j.totalFen)}</b>
                    </span>
                  </Link>
                ))
              : null}
          </div>
        </div>
      )}
    </div>
  );
}
