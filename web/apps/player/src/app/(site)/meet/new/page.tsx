import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { loadMe } from '@/lib/data';
import { requireSession } from '@/lib/guard';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { loadClubList, requireClubs } from '@/modules/clubs/lib/data';
import type { Venue } from '@/modules/clubs/lib/types';
import { CreateGame } from '@/modules/events/components/create-game';
import { requireEvents } from '@/modules/events/lib/data';

export const generateMetadata = pageTitle('games.new');

/** Every published venue, for the picker. The directory is small; 5 pages bounds it. */
async function allVenues() {
  const venues: Venue[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const list = await loadClubList(cursor ? { cursor } : {});
    if (!list.ok) return { error: list.error, venues };
    venues.push(...list.data.items.flatMap((club) => club.venues));
    if (!list.data.nextCursor) break;
    cursor = list.data.nextCursor;
  }
  return { error: null, venues };
}

export default async function NewGamePage({ searchParams }: { searchParams: Promise<{ venue?: string }> }) {
  await requireEvents();
  await requireClubs();
  const { venue } = await searchParams;
  requireSession(await loadMe(), venue ? `/meet/new?venue=${venue}` : '/meet/new');
  const [{ t }, { error, venues }] = await Promise.all([getI18n(), allVenues()]);
  return (
    <div className="wrap page-end page-narrow">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/meet">{t('games.title')}</Link> / {t('games.new')}
      </div>
      <div className="sh">
        <div>
          <h2 role="heading" aria-level={1}>
            {t('games.new')}
          </h2>
          <p>{t('games.new.sub')}</p>
        </div>
      </div>
      {error ? <ServerError error={error} /> : <CreateGame venues={venues} venueId={venue} />}
    </div>
  );
}
