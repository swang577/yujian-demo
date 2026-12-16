import Link from 'next/link';
import { Fragment } from 'react';
import { ServerError } from '@/components/server-error';
import { Chip } from '@/components/ui';
import { loadHouseholds } from '@/lib/data';
import { yuan } from '@/modules/booking/lib/logic';
import { requireSession } from '@/lib/guard';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { AnswerInvite } from '@/modules/events/components/answer-invite';
import { CancelEntry } from '@/modules/events/components/cancel-entry';
import { PayEntry } from '@/modules/events/components/pay-entry';
import { loadMySignups, requireEvents } from '@/modules/events/lib/data';
import { moneyOf, statusView, whenText } from '@/modules/events/lib/games';
import { duesOf, eventHref, stamp } from '@/modules/events/lib/tournaments';
import type { MyEntry } from '@/modules/events/lib/types';

export const generateMetadata = pageTitle('games.mine');

export default async function MySignupsPage() {
  await requireEvents();
  const [upcoming, past] = await Promise.all([loadMySignups('upcoming'), loadMySignups('past')]);
  requireSession(upcoming, '/me/signups');
  const [{ t, locale }, households] = await Promise.all([getI18n(), loadHouseholds()]);
  const names = new Map(households.ok ? households.data.flatMap((h) => h.members).map((m) => [m.id, m.name]) : []);
  const failed = !upcoming.ok ? upcoming : !past.ok ? past : null;
  // Things that wait for the family: invitations to answer, offers and unpaid places.
  const waits = (e: MyEntry) => Boolean(e.canAccept) || e.status === 'offered' || e.status === 'pending_payment' || Boolean(e.paymentDue);

  const gone = (e: MyEntry) => e.status === 'cancelled' || e.event.status === 'cancelled';
  const live = upcoming.ok ? upcoming.data.items.filter((e) => !gone(e)) : [];
  const dropped = upcoming.ok ? upcoming.data.items.filter(gone) : [];
  const calledOff = upcoming.ok ? upcoming.data.hosted.filter((g) => g.status === 'cancelled') : [];

  return (
    <div className="wrap page-end page-narrow cl-head">
      <div className="crumb">
        <Link href="/me">{t('tab.me')}</Link> / {t('games.mine')}
      </div>
      <div className="sh">
        <div>
          <h2 role="heading" aria-level={1}>
            {t('games.mine')}
          </h2>
        </div>
        <div className="ev-nav">
          <Link className="btn o" href="/meet">
            {t('games.find')}
          </Link>
          <Link className="btn o" href="/events">
            {t('ev.title')}
          </Link>
        </div>
      </div>
      {failed && !failed.ok ? <ServerError error={failed.error} /> : null}
      {upcoming.ok && past.ok
        ? (
            [
              ...(live.some(waits) ? ([['ev.mine.todo', { items: live.filter(waits), hosted: [] }]] as const) : []),
              ['games.upcoming', { items: live.filter((e) => !waits(e)), hosted: upcoming.data.hosted.filter((g) => g.status !== 'cancelled') }],
              ...(dropped.length + calledOff.length ? ([['ev.cancelled.section', { items: dropped, hosted: calledOff }]] as const) : []),
              ['games.history', past.data],
            ] as const
          ).map(([title, data]) => {
            const dues = duesOf(data.items);
            return (
            <section key={title} className="sec" aria-label={t(title)}>
              <h2>{t(title)}</h2>
              {data.items.length + data.hosted.length === 0 ? <p className="soft">{t('games.mine.empty')}</p> : null}
              {data.items.map((entry) => {
                const status = statusView(entry.status, entry.cancelReason);
                const name = names.get(entry.memberId) ?? t('games.someone');
                const label = entry.canAccept ? t('ev.status.toAccept') : entry.status === 'invited' ? t('ev.status.partner') : t(status.key, { n: entry.queuePosition ?? '' });
                const partner = (entry.players?.length ?? 0) > 1 ? entry.players?.find((p) => p.name !== name) : undefined;
                const detail = [
                  name,
                  entry.event.kind === 'tournament' ? entry.divisionName : '',
                  partner ? (partner.name ? t('ev.mine.partner', { name: partner.name }) : t('ev.mine.partner.pending')) : '',
                  whenText(entry.event.startsAt, entry.event.endsAt, locale),
                  entry.event.venue?.name,
                  entry.feeFen ? yuan(entry.feeFen) : '',
                  entry.refundStatus && entry.refundStatus !== 'none' ? t(entry.refundStatus === 'done' ? 'ev.refund.done' : 'ev.refund.requested') : '',
                  entry.status === 'invited' && entry.expiresAt ? t('ev.invite.expires', { time: stamp(entry.expiresAt, locale) }) : '',
                ];
                // one payment per registration, shown under the first of its rows
                const due = dues.find((d) => d.registrationId === entry.registrationId && data.items.find((e) => e.paymentDue && e.registrationId === d.registrationId) === entry);
                return (
                  <Fragment key={entry.entryId}>
                  <div className="ev-mine">
                    <div>
                      {entry.event.hidden ? <b>{entry.event.title}</b> : <Link href={eventHref(entry.event)}>{entry.event.title}</Link>}
                      <span>{detail.filter(Boolean).join(' · ')}</span>
                    </div>
                    <Chip tone={status.tone}>{label}</Chip>
                    {entry.canAccept ? <AnswerInvite entryId={entry.entryId} name={name} feeFen={entry.feeFen} /> : null}
                    {entry.canCancel && !entry.canAccept ? <CancelEntry
                        entryId={entry.entryId}
                        name={name}
                        waitlisted={entry.status === 'waitlisted'}
                        pair={(entry.players?.length ?? 0) > 1}
                        tournament={entry.event.kind === 'tournament'}
                        {...moneyOf(entry)}
                      /> : null}
                  </div>
                  {due ? <PayEntry {...due} label={t('ev.pay.for', { title: entry.event.title, price: yuan(due.totalFen) })} /> : null}
                  </Fragment>
                );
              })}
              {data.hosted.map((game) => (
                <div key={game.id} className="ev-mine">
                  <div>
                    {game.hidden ? <b>{game.title}</b> : <Link href={`/meet/${game.id}`}>{game.title}</Link>}
                    <span>{[whenText(game.startsAt, game.endsAt, locale), game.venue?.name, t('games.places', { n: game.takenCount, total: game.capacity })].filter(Boolean).join(' · ')}</span>
                  </div>
                  <Chip tone="navy">{t(game.status === 'cancelled' ? 'games.status.eventCancelled' : 'games.hosted')}</Chip>
                </div>
              ))}
            </section>
            );
          })
        : null}
    </div>
  );
}
