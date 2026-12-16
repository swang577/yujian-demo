import Link from 'next/link';
import type { Locale } from '@/lib/i18n';
import { fmt } from '@/lib/i18n';
import { filled, isUpcoming, needsResults, whenText, type Game } from '../lib/games';
import { gameMessages } from '../messages';

export const statusChip = (game: Pick<Game, 'status' | 'hidden'>): [string, 'hidden' | Game['status']] =>
  game.hidden ? ['chip-danger', 'hidden'] : [game.status === 'published' ? 'chip-ok' : game.status === 'draft' ? 'chip-warn' : 'chip-mute', game.status];

export function GameList({ locale, games, tab, canManage, venues }: { locale: Locale; games: Game[]; tab: 'upcoming' | 'results' | 'history'; canManage: boolean; venues: Record<string, string> }) {
  const m = gameMessages(locale);
  const inTab = (g: Game) => (tab === 'results' ? needsResults(g) : isUpcoming(g) === (tab === 'upcoming'));
  const rows = games.filter(inTab).sort((a, b) => (tab === 'upcoming' ? 1 : -1) * a.startsAt.localeCompare(b.startsAt));
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{m.title}</h1>
          <p>{m.sub}</p>
        </div>
        {canManage ? (
          <div className="toolbar">
            <Link className="btn btn-primary" href="/events/new?kind=tournament">
              {m.newTournament}
            </Link>
            <Link className="btn" href="/events/new">
              {m.new}
            </Link>
          </div>
        ) : null}
      </div>
      {!canManage ? <p className="notice notice-info">{m.readonly}</p> : null}
      <nav className="tabs" aria-label={m.title}>
        {(['upcoming', 'results', 'history'] as const).map((id) => (
          <Link key={id} href={id === 'upcoming' ? '/events' : `/events?tab=${id}`} aria-current={tab === id ? 'page' : undefined}>
            {m[id === 'results' ? 'toRecord' : id]}
          </Link>
        ))}
      </nav>
      <div className="sheet table-scroll">
        {rows.length === 0 ? (
          <div className="empty">
            <b>{m.empty}</b>
            {tab === 'upcoming' && canManage ? m.emptyHint : null}
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">{m.date}</th>
                <th scope="col">{m.name}</th>
                <th scope="col">{m.kind}</th>
                <th scope="col">{m.creator}</th>
                <th scope="col">{m.filled}</th>
                <th scope="col">{m.status}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((game) => {
                const count = filled(game);
                const [tone, status] = statusChip(game);
                return (
                  <tr key={game.id}>
                    <td className="num">{whenText(game, locale)}</td>
                    <th scope="row">
                      <Link href={`/events/${game.id}`}>{game.title}</Link>
                      <div className="help-text">{[m[game.sportId], venues[game.venueId]].filter(Boolean).join(' · ')}</div>
                    </th>
                    <td>{m[game.kind ?? 'game']}</td>
                    <td>{m[game.creatorType]}</td>
                    <td className="num">
                      {count.taken}/{count.capacity}
                      {count.waiting ? <div className="help-text">{fmt(m.waiting, { n: count.waiting })}</div> : null}
                    </td>
                    <td>
                      <span className={`chip ${tone}`}>{m[status]}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
