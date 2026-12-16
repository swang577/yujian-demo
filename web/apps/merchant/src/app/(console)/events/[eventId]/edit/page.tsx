import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readResult, todayLocal } from '@/lib/backend';
import { common, fmt } from '@/lib/i18n';
import type { MyClub } from '@/modules/clubs/lib/types';
import { GameForm } from '@/modules/events/components/game-form';
import { TournamentForm } from '@/modules/events/components/tournament-form';
import { actionsFor, type Game } from '@/modules/events/lib/games';
import { gameMessages } from '@/modules/events/messages';

export const dynamic = 'force-dynamic';

export default async function EditEventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const page = await openModulePage('events');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const { eventId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) notFound();
  if (venue.role !== 'owner' && venue.role !== 'manager') return <p className="notice notice-info">{common(locale).noAccess}</p>;
  const m = gameMessages(locale);
  const [event, club] = await Promise.all([readResult<Game>(`/v1/events/manage/${eventId}`, venue), readResult<MyClub>('/v1/clubs/me', venue)]);
  if (event.status === 404) notFound();
  if (!event.data) return <LoadFailed locale={locale} status={event.status} />;
  if (!club.data) return <LoadFailed locale={locale} status={club.status} />;
  const game = event.data;
  const venues = club.data.venues.filter((v) => (v.status === 'published' || v.id === game.venueId) && v.name).map((v) => ({ id: v.id, name: v.name, sports: v.sports }));
  const Form = game.kind === 'tournament' ? TournamentForm : GameForm;
  return (
    <>
      <p>
        <Link href={`/events/${game.id}`}>← {game.title}</Link>
      </p>
      <div className="pagehead">
        <div>
          <h1>{fmt(m.editTitle, { title: m[game.kind ?? 'game'] })}</h1>
        </div>
      </div>
      {actionsFor(game).edit ? <Form locale={locale} venues={venues} today={todayLocal()} event={game} /> : <p className="notice notice-info">{common(locale).noAccess}</p>}
    </>
  );
}
