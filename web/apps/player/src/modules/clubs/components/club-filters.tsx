'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { clubsHref, type Query } from '../lib/directory';
import { CLUB_SPORTS, type ClubFilters as Regions } from '../lib/types';

/** Every choice goes into the URL (W3). Without scripts the form still submits as a plain GET. */
export function ClubFilters({ query, cities }: { query: Query; cities: Regions['cities'] }) {
  const { t } = useI18n();
  const router = useRouter();
  const districts = cities.find((c) => c.code === query.city)?.districts ?? [];
  // a new filter starts again from the first page
  const go = (change: Partial<Query>) => router.push(clubsHref({ ...query, cursor: undefined, ...change }), { scroll: false });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    go({ q: q || undefined });
  }

  return (
    <div className="cl-filters">
      <nav className="chips cl-chips" aria-label={t('clubs.sport')}>
        {[undefined, ...CLUB_SPORTS].map((sport) => (
          <Link
            key={sport ?? 'all'}
            // cities depend on the sport, so a change of sport drops them
            href={clubsHref({ q: query.q, sport })}
            aria-current={query.sport === sport ? 'true' : undefined}
            scroll={false}
          >
            {sport ? t(`clubs.sport.${sport}`) : t('clubs.all')}
          </Link>
        ))}
      </nav>
      <form className="cl-form" action="/clubs" method="get" role="search" aria-label={t('clubs.filters')} onSubmit={submit}>
        {query.sport ? <input type="hidden" name="sport" value={query.sport} /> : null}
        <select name="city" aria-label={t('clubs.city')} value={query.city ?? ''} onChange={(e) => go({ city: e.target.value || undefined, district: undefined })}>
          <option value="">{t('clubs.city.all')}</option>
          {cities.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.count})
            </option>
          ))}
        </select>
        <select
          name="district"
          aria-label={t('clubs.district')}
          value={query.district ?? ''}
          disabled={!query.city}
          onChange={(e) => go({ district: e.target.value || undefined })}
        >
          <option value="">{t('clubs.district.all')}</option>
          {districts.map((d) => (
            <option key={d.code} value={d.code}>
              {d.name} ({d.count})
            </option>
          ))}
        </select>
        <input key={query.q ?? ''} type="search" name="q" maxLength={50} defaultValue={query.q ?? ''} placeholder={t('clubs.search')} aria-label={t('clubs.search')} />
        <button type="submit" className="btn o">
          {t('clubs.apply')}
        </button>
      </form>
    </div>
  );
}
