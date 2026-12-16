import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { SectionHead } from '@/components/soon';
import { loadCapabilities, loadSports } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { sportName } from '@/modules/sports/components/sport-band';
import { moduleOn } from '@/modules/register';

export const generateMetadata = pageTitle('tab.sports');

export default async function SportsPage() {
  const { t, locale } = await getI18n();
  const [sports, caps] = await Promise.all([loadSports(), loadCapabilities()]);
  if (!moduleOn(caps, 'sports')) {
    return (
      <div className="wrap">
        <h1>{t('family.unavailable')}</h1>
      </div>
    );
  }
  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('sports.title')}
      </div>
      <h1 className="sr-only">{t('sports.title')}</h1>
      {sports.ok ? (
        <>
          <SectionHead title={t('sports.title')} />
          <div className="duo">
            {sports.data
              .filter((s) => s.open)
              .map((s) => (
                <Link key={s.id} href={`/sports/${s.id}`} className="duoc" data-photo={s.id} style={{ backgroundColor: s.id === 'fencing' ? '#17324F' : '#0B7A5C' }}>
                  <h3>{sportName(s, locale)}</h3>
                  <span>{t('home.more')} →</span>
                </Link>
              ))}
          </div>
          <div className="later-head">
            <SectionHead title={t('sports.later')} sub={t('sports.laterSub')} />
          </div>
          <div className="chips" role="list" aria-label={t('sports.closed')}>
            {sports.data
              .filter((s) => !s.open)
              .map((s) => (
                <Link key={s.id} href={`/sports/${s.id}`} role="listitem">
                  <span className="sdot" aria-hidden="true" />
                  {sportName(s, locale)}
                  <span className="sr-only"> {t('sports.closed')}</span>
                </Link>
              ))}
          </div>
        </>
      ) : (
        <ServerError error={sports.error} title={t('sports.error')} />
      )}
    </div>
  );
}
