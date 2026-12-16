import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { MATCH_PAGE, matchContext, matchSides, matchesQuery, scoreText, type AdminMatchList } from '@/lib/matches';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function MatchesPage({ searchParams }: { searchParams: Promise<{ eventId?: string; offset?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('matches');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const { eventId, offset, query } = matchesQuery(await searchParams);
  const list = await read<AdminMatchList>(`/v1/admin/rankings/matches?${query}`);
  const page = (next: number) => `/matches?${new URLSearchParams({ ...(eventId ? { eventId } : {}), offset: String(next) })}`;

  return (
    <>
      <PageHead title={title} sub={en ? 'Recorded matches of every club. Corrections rewrite ratings and are audited.' : '全部俱乐部已录的比赛。更正会改写积分，并记入审计。'} />

      <section className="sec" aria-labelledby="matches-h">
        <div className="sh">
          <h2 id="matches-h">{en ? 'Matches, newest first' : '比赛（新到旧）'}</h2>
        </div>
        <form className="filters" action="/matches" method="get" role="search">
          <div className="field">
            <label htmlFor="match-event">{en ? 'Event ID' : '活动编号'}</label>
            <input id="match-event" name="eventId" defaultValue={eventId} />
          </div>
          <button type="submit" className="btn sm">
            {en ? 'Search' : '搜索'}
          </button>
        </form>
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry="/matches" />
        ) : list.data.items.length === 0 ? (
          <Empty title={en ? 'No recorded match' : '没有已录的比赛'} />
        ) : (
          <ul className="rows top">
            {list.data.items.map((match) => (
              <li key={match.id}>
                <div>
                  <b>{matchSides(match)}</b> <span className="tag">{match.sportId}</span>
                  <span className="tag">{match.discipline === 'singles' ? (en ? 'Singles' : '单打') : en ? 'Doubles' : '双打'}</span>
                  {match.status === 'voided' ? <span className="tag r">{en ? 'Voided' : '已作废'}</span> : null}
                  <div className="sub">
                    <span className="num">{formatShanghai(match.playedAt)}</span> · {match.roundLabel || '—'} ·{' '}
                    <span className="num">{match.outcome === 'walkover' ? (en ? 'walkover' : '弃权') : scoreText(match.scores)}</span> · {en ? 'winner' : '胜方'} {match.winner.toUpperCase()} · <code>{match.eventId}</code>
                  </div>
                  {match.status === 'voided' ? null : (
                    <>
                      <details className="op">
                        <summary>{en ? 'Correct' : '更正'}</summary>
                        <ActionForm id="matchCorrect" locale={locale} context={matchContext(match)} />
                      </details>
                      <details className="op">
                        <summary>{en ? 'Void' : '作废'}</summary>
                        <ActionForm id="matchVoid" locale={locale} context={matchContext(match)} />
                      </details>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {list.ok && (offset > 0 || list.data.items.length === MATCH_PAGE) ? (
          <p className="more">
            {offset > 0 ? (
              <a className="btn o sm" href={page(Math.max(0, offset - MATCH_PAGE))}>
                {en ? 'Previous page' : '上一页'}
              </a>
            ) : null}{' '}
            {list.data.items.length === MATCH_PAGE ? (
              <a className="btn o sm" href={page(offset + MATCH_PAGE)}>
                {en ? 'Next page' : '下一页'}
              </a>
            ) : null}
          </p>
        ) : null}
      </section>

      <section className="sec" aria-labelledby="replay-h">
        <div className="sh">
          <h2 id="replay-h">{en ? 'Replay ratings' : '重算积分'}</h2>
        </div>
        <ActionForm id="ratingReplay" locale={locale} />
      </section>
    </>
  );
}
