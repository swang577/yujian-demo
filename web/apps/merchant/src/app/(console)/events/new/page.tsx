import Link from 'next/link';
import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readResult, todayLocal } from '@/lib/backend';
import { common } from '@/lib/i18n';
import type { MyClub } from '@/modules/clubs/lib/types';
import { GameForm } from '@/modules/events/components/game-form';
import { TournamentForm } from '@/modules/events/components/tournament-form';
import { gameMessages } from '@/modules/events/messages';
import { addDays } from '@/lib/shanghai';

export const dynamic = 'force-dynamic';

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const page = await openModulePage('events');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const m = gameMessages(locale);
  const tournament = (await searchParams).kind === 'tournament';
  if (venue.role !== 'owner' && venue.role !== 'manager') {
    return <p className="notice notice-info">{common(locale).noAccess}</p>;
  }
  const club = await readResult<MyClub>('/v1/clubs/me', venue);
  if (!club.data) return <LoadFailed locale={locale} status={club.status} />;
  const venues = club.data.venues.filter((v) => v.status === 'published' && v.name).map((v) => ({ id: v.id, name: v.name, sports: v.sports }));
  return (
    <>
      <p>
        <Link href="/events">← {m.back}</Link>
      </p>
      <div className="pagehead">
        <div>
          <h1>{tournament ? m.newTournament : m.new}</h1>
        </div>
      </div>
      {venues.length === 0 ? (
        <div className="sheet">
          <div className="empty">
            <b>{m.noVenue}</b>
            <div>
              <Link className="btn" href="/club-profile">
                {m.toProfile}
              </Link>
            </div>
          </div>
        </div>
      ) : tournament ? (
        <TournamentForm locale={locale} venues={venues} today={addDays(todayLocal(), 14)} />
      ) : (
        <GameForm locale={locale} venues={venues} today={addDays(todayLocal(), 1)} />
      )}
    </>
  );
}
