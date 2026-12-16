import { isModuleEnabled } from '@aiyundong/module-sdk';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readResult } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { common, fmt } from '@/lib/i18n';
import { Results } from '@/modules/events/components/results';
import type { Game, RosterRow } from '@/modules/events/lib/games';
import type { Match } from '@/modules/events/lib/results';
import { gameMessages } from '@/modules/events/messages';

export const dynamic = 'force-dynamic';

export default async function ResultsPage({ params }: { params: Promise<{ eventId: string }> }) {
  const page = await openModulePage('events');
  if (!page.venue) return page.blocked;
  const caps = await getCapabilities();
  if (!caps.ok || !isModuleEnabled('rankings', caps.capabilities)) notFound();
  const { locale, venue } = page;
  const { eventId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) notFound();
  if (venue.role === 'front_desk') return <p className="notice notice-info">{common(locale).noAccess}</p>;
  const [event, roster, matches] = await Promise.all([
    readResult<Game>(`/v1/events/manage/${eventId}`, venue),
    readResult<{ items: RosterRow[] }>(`/v1/events/manage/${eventId}/roster`, venue),
    readResult<{ items: Match[] }>(`/v1/rankings/manage/events/${eventId}/matches`, venue),
  ]);
  if (event.status === 404) notFound();
  if (!event.data) return <LoadFailed locale={locale} status={event.status} />;
  if (!roster.data) return <LoadFailed locale={locale} status={roster.status} />;
  if (!matches.data) return <LoadFailed locale={locale} status={matches.status} />;
  const game = event.data;
  if (!game.rated) notFound();
  return (
    <>
      <p>
        <Link href={`/events/${game.id}`}>← {game.title}</Link>
      </p>
      <div className="pagehead">
        <div>
          <h1>{fmt(gameMessages(locale).resultsTitle, { title: game.title })}</h1>
        </div>
      </div>
      <Results locale={locale} game={game} roster={roster.data.items} matches={matches.data.items} canCorrect={venue.role === 'owner' || venue.role === 'manager'} />
    </>
  );
}
