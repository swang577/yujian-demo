import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readResult } from '@/lib/backend';
import type { MyClub } from '@/modules/clubs/lib/types';
import { GameList } from '@/modules/events/components/game-list';
import type { Game } from '@/modules/events/lib/games';

export const dynamic = 'force-dynamic';

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const page = await openModulePage('events');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const [games, club, { tab }] = await Promise.all([
    readResult<{ items: Game[] }>('/v1/events/manage', venue),
    readResult<MyClub>('/v1/clubs/me', venue),
    searchParams,
  ]);
  if (!games.data) return <LoadFailed locale={locale} status={games.status} />;
  return (
    <GameList
      locale={locale}
      games={games.data.items}
      tab={tab === 'history' || tab === 'results' ? tab : 'upcoming'}
      // cosmetic: the backend refuses other roles
      canManage={venue.role === 'owner' || venue.role === 'manager'}
      venues={Object.fromEntries((club.data?.venues ?? []).map((v) => [v.id, v.name]))}
    />
  );
}
