'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/components/i18n-provider';
import { CLUB_SPORTS, type ClubFilters } from '@/modules/clubs/lib/types';
import { tournamentsHref, type TournamentQuery } from '../lib/tournaments';

/** Sport, city and month live in the URL (W3). */
export function TournamentFilters({ query, cities }: { query: TournamentQuery; cities: ClubFilters['cities'] }) {
  const { t } = useI18n();
  const router = useRouter();
  const href = (change: Partial<TournamentQuery>) => tournamentsHref({ ...query, cursor: undefined, ...change });
  const go = (change: Partial<TournamentQuery>) => router.push(href(change), { scroll: false });

  return (
    <div className="cl-filters">
      <nav className="chips cl-chips" aria-label={t('clubs.sport')}>
        {[undefined, ...CLUB_SPORTS].map((sport) => (
          <Link key={sport ?? 'all'} href={href({ sport, city: undefined })} aria-current={query.sport === sport ? 'true' : undefined} scroll={false}>
            {sport ? t(`clubs.sport.${sport}`) : t('clubs.all')}
          </Link>
        ))}
      </nav>
      <form className="cl-form" aria-label={t('clubs.filters')} onSubmit={(e) => e.preventDefault()}>
        <select aria-label={t('clubs.city')} value={query.city ?? ''} onChange={(e) => go({ city: e.target.value || undefined })}>
          <option value="">{t('clubs.city.all')}</option>
          {cities.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
        <input type="month" aria-label={t('ev.month')} value={query.month ?? ''} onChange={(e) => go({ month: e.target.value || undefined })} />
      </form>
    </div>
  );
}
