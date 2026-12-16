'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/components/i18n-provider';
import { CLUB_SPORTS, type ClubFilters } from '@/modules/clubs/lib/types';
import { rankHref, youthBoard, type BoardQuery } from '../lib/query';
import { AGE_GROUPS } from '../lib/types';

export function BoardFilters({ query, cities, clubs }: { query: BoardQuery; cities: ClubFilters['cities']; clubs: Array<{ tenantId: string; name: string }> }) {
  const { t } = useI18n();
  const router = useRouter();
  const href = (change: Partial<BoardQuery>) => rankHref({ ...query, cursor: undefined, ...change });
  const go = (change: Partial<BoardQuery>) => router.push(href(change), { scroll: false });

  return (
    <div className="cl-filters">
      <nav className="chips cl-chips" aria-label={t('clubs.sport')}>
        {CLUB_SPORTS.map((sport) => (
          <Link key={sport} href={href({ sport, club: undefined, city: undefined })} aria-current={query.sport === sport ? 'true' : undefined} scroll={false}>
            {t(`clubs.sport.${sport}`)}
          </Link>
        ))}
      </nav>
      {query.sport === 'badminton' ? (
        <nav className="chips cl-chips" aria-label={t('rk.discipline')}>
          {(['singles', 'doubles'] as const).map((discipline) => (
            <Link key={discipline} href={href({ discipline })} aria-current={query.discipline === discipline ? 'true' : undefined} scroll={false}>
              {t(`rk.${discipline}`)}
            </Link>
          ))}
        </nav>
      ) : null}
      <form className="cl-form" aria-label={t('clubs.filters')} onSubmit={(e) => e.preventDefault()}>
        <select aria-label={t('clubs.city')} value={query.city ?? ''} onChange={(e) => go({ city: e.target.value || undefined })}>
          <option value="">{t('clubs.city.all')}</option>
          {cities.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
        <select aria-label={t('rk.club')} disabled={youthBoard(query.age)} value={query.club ?? ''} onChange={(e) => go({ club: e.target.value || undefined })}>
          <option value="">{t(youthBoard(query.age) ? 'rk.club.youth' : 'rk.club.all')}</option>
          {clubs.map((c) => (
            <option key={c.tenantId} value={c.tenantId}>
              {c.name}
            </option>
          ))}
        </select>
        <select aria-label={t('rk.age')} value={query.age ?? ''} onChange={(e) => {
          const age = (e.target.value || undefined) as BoardQuery['age'];
          go({ age, club: youthBoard(age) ? undefined : query.club });
        }}>
          <option value="">{t('rk.age.all')}</option>
          {AGE_GROUPS.map((age) => (
            <option key={age} value={age}>
              {t(`rk.age.${age}`)}
            </option>
          ))}
        </select>
      </form>
    </div>
  );
}
