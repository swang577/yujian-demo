import { ActionForm } from '@/components/action-form';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { EVENT_KIND, EVENT_STATUS, PAGE, eventsQuery, reasonLabel, type AdminEventList, type EventReportList } from '@/lib/events';
import { formatShanghai } from '@/lib/format';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; offset?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('events');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const { q, status, offset, query } = eventsQuery(await searchParams);
  const [reports, list] = await Promise.all([read<EventReportList>('/v1/admin/events/reports'), read<AdminEventList>(`/v1/admin/events?${query}`)]);
  const hide = (id: string, name: string) => (
    <details className="op">
      <summary>{en ? 'Hide' : '下架'}</summary>
      <ActionForm id="eventHide" locale={locale} context={{ id, name }} />
    </details>
  );
  const page = (next: number) => `/events?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), offset: String(next) })}`;

  return (
    <>
      <PageHead title={title} sub={en ? 'Casual games and tournaments: open reports and the full list' : '球局与赛事：待处理举报与全部列表'} />

      <section className="sec" aria-labelledby="reports-h">
        <div className="sh">
          <h2 id="reports-h">
            {en ? 'Open reports' : '待处理举报'} {reports.ok ? <span className="tag m num">{reports.data.items.length}</span> : null}
          </h2>
        </div>
        {!reports.ok ? (
          <LoadError code={reports.code} locale={locale} retry="/events" />
        ) : reports.data.items.length === 0 ? (
          <Empty title={en ? 'No open report' : '没有待处理的举报'} />
        ) : (
          <ul className="rows top">
            {reports.data.items.map((report) => (
              <li key={report.id}>
                <div>
                  <span className="tag r">{reasonLabel(report.reason, locale)}</span> <b>{report.eventTitle}</b>
                  {report.note ? <p className="quote">{report.note}</p> : null}
                  <div className="sub">
                    <span className="num">{formatShanghai(report.createdAt)}</span> · <code>{report.eventId}</code>
                  </div>
                  {hide(report.eventId, report.eventTitle)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sec" aria-labelledby="events-h">
        <div className="sh">
          <h2 id="events-h">{en ? 'All games and tournaments' : '全部球局与赛事'}</h2>
        </div>
        <form className="filters" action="/events" method="get" role="search">
          <div className="field">
            <label htmlFor="event-q">{en ? 'Title' : '标题'}</label>
            <input id="event-q" name="q" type="search" maxLength={50} defaultValue={q} />
          </div>
          <div className="field">
            <label htmlFor="event-status">{en ? 'Status' : '状态'}</label>
            <select id="event-status" name="status" defaultValue={status}>
              <option value="">{en ? 'All' : '全部'}</option>
              {Object.entries(EVENT_STATUS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label[locale]}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn sm">
            {en ? 'Search' : '搜索'}
          </button>
        </form>
        {!list.ok ? (
          <LoadError code={list.code} locale={locale} retry="/events" />
        ) : list.data.items.length === 0 ? (
          <Empty title={q || status ? (en ? 'Nothing matches' : '没有匹配的结果') : en ? 'No games or tournaments yet' : '还没有球局或赛事'} />
        ) : (
          <ul className="rows top">
            {list.data.items.map((event) => (
              <li key={event.id}>
                <div>
                  <b>{event.title}</b> <span className="tag">{EVENT_KIND[event.kind][locale]}</span> <span className="tag">{EVENT_STATUS[event.status][locale]}</span>
                  {event.hidden ? <span className="tag r">{en ? 'Hidden' : '已下架'}</span> : null}
                  <div className="sub">
                    <span className="num">{formatShanghai(event.startsAt)}</span> · {event.creatorType === 'club' ? (en ? 'by a club' : '俱乐部发起') : en ? 'by a player' : '球友发起'}
                    {event.cancelReason ? ` · ${event.cancelReason}` : ''} · <code>{event.id}</code>
                  </div>
                  {event.kind === 'tournament' ? (
                    <div>
                      <a href={`/matches?eventId=${event.id}`}>{en ? 'Match results' : '查看成绩'}</a>
                    </div>
                  ) : null}
                  {event.hidden ? null : hide(event.id, event.title)}
                </div>
              </li>
            ))}
          </ul>
        )}
        {list.ok && (offset > 0 || list.data.items.length === PAGE) ? (
          <p className="more">
            {offset > 0 ? (
              <a className="btn o sm" href={page(Math.max(0, offset - PAGE))}>
                {en ? 'Previous page' : '上一页'}
              </a>
            ) : null}{' '}
            {list.data.items.length === PAGE ? (
              <a className="btn o sm" href={page(offset + PAGE)}>
                {en ? 'Next page' : '下一页'}
              </a>
            ) : null}
          </p>
        ) : null}
      </section>
    </>
  );
}
