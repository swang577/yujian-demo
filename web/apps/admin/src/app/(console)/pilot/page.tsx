import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { METRICS, pilotRange, query, type PilotDashboard } from '@/lib/ops';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function PilotPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { locale, en, title, allowed, read } = await openSection('pilot');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const range = pilotRange(await searchParams);
  const found = await read<PilotDashboard>(`/v1/admin/pilot-dashboard?${query(range)}`);
  const head = METRICS.map(([key, zh, english]) => <th key={key}>{en ? english : zh}</th>);
  return (
    <>
      <PageHead title={title} sub={en ? 'Daily operations, Asia/Shanghai days' : '按上海时间自然日统计的运营数据'} />
      <form className="filters" action="/pilot" method="get">
        <div className="field">
          <label htmlFor="pilot-from">{en ? 'From' : '开始日期'}</label>
          <input id="pilot-from" name="from" type="date" defaultValue={range.from} />
        </div>
        <div className="field">
          <label htmlFor="pilot-to">{en ? 'To (at most 92 days)' : '结束日期（最多 92 天）'}</label>
          <input id="pilot-to" name="to" type="date" defaultValue={range.to} />
        </div>
        <button type="submit" className="btn sm">
          {en ? 'Show' : '查看'}
        </button>
      </form>
      {!found.ok ? (
        <LoadError code={found.code} locale={locale} retry="/pilot" />
      ) : (
        <>
          <div className="stats">
            {METRICS.map(([key, zh, english]) => (
              <div className="stat" key={key}>
                <span>{en ? english : zh}</span>
                <b className="num">{found.data.totals[key]}</b>
              </div>
            ))}
          </div>
          <section className="sec" aria-labelledby="venues-h">
            <div className="sh">
              <h2 id="venues-h">{en ? 'By venue' : '各场馆合计'}</h2>
            </div>
            {found.data.venues.length === 0 ? (
              <Empty title={en ? 'No verified venue yet' : '还没有已认证场馆'} />
            ) : (
              <div className="tw">
                <table>
                  <thead>
                    <tr>
                      <th>{en ? 'Venue' : '场馆'}</th>
                      {head}
                    </tr>
                  </thead>
                  <tbody>
                    {found.data.venues.map((venue) => (
                      <tr key={venue.tenantId}>
                        <td>
                          <a href={`/merchants/${venue.tenantId}`}>{venue.name}</a>
                        </td>
                        {METRICS.map(([key]) => (
                          <td className="num" key={key}>
                            {venue.totals[key]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="sec" aria-labelledby="days-h">
            <div className="sh">
              <h2 id="days-h">{en ? 'By day, whole platform' : '全平台每日'}</h2>
            </div>
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>{en ? 'Date' : '日期'}</th>
                    {head}
                  </tr>
                </thead>
                <tbody>
                  {[...found.data.days].reverse().map((day) => (
                    <tr key={day.date}>
                      <td className="num">{day.date}</td>
                      {METRICS.map(([key]) => (
                        <td className="num" key={key}>
                          {day[key]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
