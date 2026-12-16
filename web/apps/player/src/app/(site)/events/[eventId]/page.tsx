import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Art } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { Banner, Chip } from '@/components/ui';
import { loadHouseholds, loadMe } from '@/lib/data';
import { getI18n } from '@/lib/i18n/server';
import { sportColor } from '@/lib/svc-types';
import { CopyAddress } from '@/modules/clubs/components/copy-address';
import { yuan } from '@/modules/booking/lib/logic';
import { AnswerInvite } from '@/modules/events/components/answer-invite';
import { CancelEntry } from '@/modules/events/components/cancel-entry';
import { PayEntry } from '@/modules/events/components/pay-entry';
import { ReportButton } from '@/modules/events/components/report-button';
import { loadGame, requireEvents } from '@/modules/events/lib/data';
import { moneyOf, statusView, typeKey, whenText } from '@/modules/events/lib/games';
import { duesOf, birthText, stamp, stateOf } from '@/modules/events/lib/tournaments';
import { EventResults } from '@/modules/rankings/components/event-results';
import { loadEventResults } from '@/modules/rankings/lib/data';

type Props = { params: Promise<{ eventId: string }> };

export async function generateMetadata({ params }: Props) {
  await requireEvents();
  const event = await loadGame((await params).eventId);
  return event.ok ? { title: event.data.title } : {};
}

export default async function TournamentPage({ params }: Props) {
  await requireEvents();
  const result = await loadGame((await params).eventId);
  const [{ t, locale }, me] = await Promise.all([getI18n(), loadMe()]);
  if (!result.ok) {
    return (
      <div className="wrap page-end">
        <ServerError error={result.error} />
      </div>
    );
  }
  const event = result.data;
  if (event.kind === 'game') redirect(`/meet/${event.id}`);
  const households = me.ok && event.myEntries.length ? await loadHouseholds() : null;
  const results = await loadEventResults(event.id);
  const dues = duesOf(event.myEntries);
  const refunding = event.myEntries.filter((e) => e.status === 'cancelled' && e.refundStatus && e.refundStatus !== 'none');
  const names = new Map(households?.ok ? households.data.flatMap((h) => h.members).map((m) => [m.id, m.name]) : []);
  const state = stateOf(event);
  const open = event.status === 'published' && event.signupState === 'open';
  const live = event.myEntries.filter((e) => e.status !== 'cancelled');
  const upcoming = event.status === 'published' && new Date(event.startsAt) > new Date();
  const signupHref = `/events/${event.id}/signup`;
  const loginHref = `/login?next=${encodeURIComponent(signupHref)}`;
  const divisionName = (id: string) => event.divisions.find((d) => d.id === id)?.name ?? '';

  return (
    <div className="wrap page-end cl-head">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/events">{t('ev.title')}</Link> / {event.title}
      </div>
      <div className="dhd" style={{ backgroundColor: sportColor(event.sportId) }}>
        <span className="av" aria-hidden="true">
          <Art name={event.sportId === 'fencing' ? 'mask' : 'badminton'} />
        </span>
        <div>
          <h2 role="heading" aria-level={1}>
            {event.title}
          </h2>
          <p>{[t(`clubs.sport.${event.sportId}`), whenText(event.startsAt, event.endsAt, locale), t(state.key)].join(' · ')}</p>
        </div>
      </div>
      {event.status === 'cancelled' ? <Banner tone="warn">{t('ev.state.cancelled')}</Banner> : null}
      <div className="res">
        <div>
          <div className="sec">
            <h2>{t('ev.info')}</h2>
            <div className="src">
              {t('games.time')}
              <span>{whenText(event.startsAt, event.endsAt, locale)}</span>
            </div>
            {event.venue ? (
              <>
                <div className="src">
                  {t('games.new.venue')}
                  <span>
                    <Link href={`/venues/${event.venue.id}`}>{event.venue.name}</Link>
                  </span>
                </div>
                {event.venue.addressLine ? (
                  <div className="src cl-address">
                    {t('clubs.address')}
                    <span>{event.venue.addressLine}</span>
                    <CopyAddress address={event.venue.addressLine} />
                  </div>
                ) : null}
              </>
            ) : null}
            {event.club ? (
              <div className="src">
                {t('clubs.club')}
                <span>
                  <Link href={`/clubs/${event.club.tenantId}`}>{event.club.name}</Link>
                </span>
              </div>
            ) : null}
            {event.signupOpensAt && event.signupClosesAt ? (
              <div className="src">
                {t('ev.window')}
                <span>{t('ev.window.value', { from: stamp(event.signupOpensAt, locale), to: stamp(event.signupClosesAt, locale) })}</span>
              </div>
            ) : null}
            <div className="src">
              {t('ev.refund')}
              <span>{event.divisions.some((d) => d.feeFen) ? t('ev.refund.paid', { n: event.refundCutoffHours ?? 24 }) : t('ev.refund.free')}</span>
            </div>
            {event.description ? <p className="cl-text">{event.description}</p> : null}
          </div>
          <div className="sec">
            <h2>{t('ev.divisions')}</h2>
            <div className="tw">
              <table className="ev-table">
                <thead>
                  <tr>
                    {(['division', 'age', 'type', 'fee', 'places', 'waiting'] as const).map((col) => (
                      <th key={col} scope="col">
                        {t(`ev.col.${col}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {event.divisions.map((d) => {
                    const born = birthText(d);
                    return (
                      <tr key={d.id}>
                        <th scope="row">{d.name}</th>
                        <td>{t(born.key, { from: born.from, to: born.to })}</td>
                        <td>{[t(typeKey(d)), d.genderRule === 'men' || d.genderRule === 'women' ? t(`games.gender.${d.genderRule}`) : '', d.entryUnit === 'pair' ? t('ev.pair') : ''].filter(Boolean).join(' · ')}</td>
                        <td className="num">{d.feeFen ? yuan(d.feeFen) : t('ev.fee.free')}</td>
                        <td className="num">
                          {d.takenCount}/{d.capacity}
                        </td>
                        <td className="num">{d.waitlistCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          {event.participants?.length ? (
            <div className="sec">
              <h2>{t('ev.people')}</h2>
              <p>
                {event.participants.map((p, i) => (
                  <span key={i} className="tag">
                    {[p.name, p.partnerName].filter(Boolean).join(' / ')} · {divisionName(p.divisionId)}
                  </span>
                ))}
              </p>
            </div>
          ) : null}
          {results ? <EventResults results={results} divisions={event.divisions} t={t} locale={locale} /> : null}
        </div>
        <div className="sec stick cl-act">
          <h2>{t('games.signup')}</h2>
          <p>
            <Chip tone={state.tone}>{t(state.key)}</Chip>
          </p>
          {live.map((entry) => {
            const name = names.get(entry.memberId) ?? t('games.someone');
            const status = statusView(entry.status);
            const label = entry.canAccept ? t('ev.status.toAccept') : entry.status === 'invited' ? t('ev.status.partner') : t(status.key, { n: entry.queuePosition ?? '' });
            return (
              <div key={entry.entryId} className="src cl-address">
                <b>
                  {name} · {divisionName(entry.divisionId)}
                </b>
                <Chip tone={status.tone}>{label}</Chip>
                {entry.canAccept ? <AnswerInvite entryId={entry.entryId} name={name} feeFen={entry.feeFen} /> : null}
                {upcoming && entry.canCancel !== false && !entry.canAccept ? (
                  <CancelEntry
                    entryId={entry.entryId}
                    name={name}
                    waitlisted={entry.status === 'waitlisted'}
                    pair={event.divisions.find((d) => d.id === entry.divisionId)?.entryUnit === 'pair'}
                    tournament
                    {...moneyOf(entry)}
                  />
                ) : null}
              </div>
            );
          })}
          {dues.map((due) => (
            <PayEntry key={due.registrationId} {...due} />
          ))}
          {refunding.map((entry) => (
            <div key={entry.entryId} className="src cl-address">
              <b>
                {names.get(entry.memberId) ?? t('games.someone')} · {divisionName(entry.divisionId)}
              </b>
              <Chip tone="neutral">{t(entry.refundStatus === 'done' ? 'ev.refund.done' : 'ev.refund.requested')}</Chip>
            </div>
          ))}
          {open ? (
            // fixed above the tab bar on narrow screens, where this column is far below the fold
            <div className="ev-cta">
              <Link className="btn" href={me.ok ? signupHref : loginHref}>
                {t(!me.ok ? 'ev.signup.login' : live.length ? 'games.joinMore' : 'ev.signup')}
              </Link>
            </div>
          ) : null}
          <ReportButton eventId={event.id} signedIn={me.ok} loginHref={`/login?next=${encodeURIComponent(`/events/${event.id}`)}`} />
        </div>
      </div>
    </div>
  );
}
