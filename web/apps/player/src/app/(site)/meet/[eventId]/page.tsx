import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Art } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { Banner } from '@/components/ui';
import { loadHouseholds, loadMe, loadMember } from '@/lib/data';
import { getI18n } from '@/lib/i18n/server';
import { sportColor } from '@/lib/svc-types';
import { CopyAddress } from '@/modules/clubs/components/copy-address';
import { GamePanel, type PanelMember } from '@/modules/events/components/game-panel';
import { loadGame, requireEvents } from '@/modules/events/lib/data';
import { levelRange, typeKey, whenText } from '@/modules/events/lib/games';

type Props = { params: Promise<{ eventId: string }>; searchParams: Promise<{ created?: string }> };

export async function generateMetadata({ params }: Props) {
  await requireEvents();
  const game = await loadGame((await params).eventId);
  return game.ok ? { title: game.data.title } : {};
}

export default async function GamePage({ params, searchParams }: Props) {
  await requireEvents();
  const result = await loadGame((await params).eventId);
  const [{ t, locale }, me, { created }] = await Promise.all([getI18n(), loadMe(), searchParams]);
  if (!result.ok) {
    return (
      <div className="wrap page-end">
        <ServerError error={result.error} />
      </div>
    );
  }
  const game = result.data;
  if (game.kind === 'tournament') redirect(`/events/${game.id}`);
  const households = me.ok ? await loadHouseholds() : null;
  let members: PanelMember[] = households?.ok ? households.data.flatMap((h) => h.members) : [];
  // the household summary has no birth date; read it only when a birth window needs it
  if (game.divisions.some((d) => d.birthDateFrom || d.birthDateTo)) {
    members = await Promise.all(
      members.map(async (m) => {
        const full = await loadMember(m.id);
        return full.ok ? { ...m, dateOfBirth: full.data.dateOfBirth } : m;
      }),
    );
  }

  return (
    <div className="wrap page-end cl-head">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/meet">{t('games.title')}</Link> / {game.title}
      </div>
      <div className="dhd" style={{ backgroundColor: sportColor(game.sportId) }}>
        <span className="av" aria-hidden="true">
          <Art name={game.sportId === 'fencing' ? 'mask' : 'badminton'} />
        </span>
        <div>
          <h2 role="heading" aria-level={1}>
            {game.title}
          </h2>
          <p>{[t(`clubs.sport.${game.sportId}`), whenText(game.startsAt, game.endsAt, locale), t('games.free'), ...(game.rated ? [t('games.ranked')] : [])].join(' · ')}</p>
        </div>
      </div>
      {game.status === 'cancelled' ? <Banner tone="warn">{t('games.closed.cancelled')}</Banner> : null}
      {created && game.isHost && game.myEntries.length === 0 ? <Banner tone="ok">{t('games.created')}</Banner> : null}
      <div className="res">
        <div>
          <div className="sec">
            <h2>{t('games.info')}</h2>
            <div className="src">
              {t('games.time')}
              <span>{whenText(game.startsAt, game.endsAt, locale)}</span>
            </div>
            {game.venue ? (
              <>
                <div className="src">
                  {t('games.new.venue')}
                  <span>
                    <Link href={`/venues/${game.venue.id}`}>{game.venue.name}</Link>
                  </span>
                </div>
                {game.venue.addressLine ? (
                  <div className="src cl-address">
                    {t('clubs.address')}
                    <span>{game.venue.addressLine}</span>
                    <CopyAddress address={game.venue.addressLine} />
                  </div>
                ) : null}
              </>
            ) : null}
            {game.club ? (
              <div className="src">
                {t('clubs.club')}
                <span>
                  <Link href={`/clubs/${game.club.tenantId}`}>{game.club.name}</Link>
                </span>
              </div>
            ) : null}
            <div className="src">
              {t('games.host')}
              <span>{t(game.isHost ? 'games.host.you' : game.creatorType === 'club' ? 'games.host.club' : 'games.host.player')}</span>
            </div>
            {game.divisions.map((d) => {
              const level = levelRange(d.levelMin, d.levelMax);
              return (
                <div key={d.id} className="src">
                  {[t(typeKey(d)), d.genderRule === 'open' || d.genderRule === 'mixed' ? null : t(`games.gender.${d.genderRule}`), game.sportId === 'badminton' ? t(level.key, { n: level.n }) : null]
                    .filter(Boolean)
                    .join(' · ')}
                  <span>
                    {t('games.places', { n: d.takenCount, total: d.capacity })}
                    {d.waitlistCount ? ` · ${t('games.waiting', { n: d.waitlistCount })}` : ''}
                  </span>
                </div>
              );
            })}
            {game.description ? <p className="cl-text">{game.description}</p> : null}
          </div>
          {game.participants ? (
            <div className="sec">
              <h2>{t('games.people')}</h2>
              <p>
                {game.participants.map((p, i) => (
                  <span key={i} className="tag">
                    {p.name}
                  </span>
                ))}
              </p>
            </div>
          ) : null}
        </div>
        <GamePanel game={game} signedIn={me.ok} members={members} openSignup={Boolean(created)} />
      </div>
    </div>
  );
}
