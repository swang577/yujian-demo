import { isModuleEnabled } from '@aiyundong/module-sdk';
import { notFound } from 'next/navigation';
import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readResult } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import type { MyClub } from '@/modules/clubs/lib/types';
import { GameDetail } from '@/modules/events/components/game-detail';
import type { Game, RosterRow } from '@/modules/events/lib/games';

export const dynamic = 'force-dynamic';

export default async function EventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const page = await openModulePage('events');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const { eventId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) notFound();
  const [event, roster, club] = await Promise.all([
    readResult<Game>(`/v1/events/manage/${eventId}`, venue),
    readResult<{ items: RosterRow[] }>(`/v1/events/manage/${eventId}/roster`, venue),
    readResult<MyClub>('/v1/clubs/me', venue),
  ]);
  if (event.status === 404 || roster.status === 404) notFound();
  if (!event.data) return <LoadFailed locale={locale} status={event.status} />;
  if (!roster.data) return <LoadFailed locale={locale} status={roster.status} />;
  const game = event.data;
  const caps = await getCapabilities();
  const results = caps.ok && isModuleEnabled('rankings', caps.capabilities) && game.rated && (game.status === 'published' || game.status === 'completed');
  return (
    <GameDetail
      locale={locale}
      game={game}
      roster={roster.data.items}
      resultsHref={results ? `/events/${game.id}/results` : undefined}
      canManage={venue.role === 'owner' || venue.role === 'manager'}
      venueName={club.data?.venues.find((v) => v.id === game.venueId)?.name ?? ''}
    />
  );
}
