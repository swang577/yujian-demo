import { openModulePage } from '@/components/page-gate';
import { readJson, readResult, todayLocal } from '@/lib/backend';
import { common } from '@/lib/i18n';
import { pick, shortId } from '@/lib/labels';
import { formatFen } from '@/lib/money';
import { heatRows, reportRange, revenueTotals, type AttendanceRow, type Heatmap, type Liability, type Prepaid, type RevenueRow } from '@/modules/merchant-reports/lib/reports';

export const dynamic = 'force-dynamic';

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const page = await openModulePage('merchant-reports');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const q = await searchParams;
  const { from, to, clamped } = reportRange(q.from, q.to, todayLocal());
  const range = `from=${from}&to=${to}`;
  const [revenue, heat, attendance, liability, resources] = await Promise.all([
    readResult<{ rows: RevenueRow[]; totals: { platform: number; frontDesk: number }; prepaid?: Prepaid }>(`/v1/merchant-reports/revenue?${range}`, venue),
    readResult<Heatmap>(`/v1/merchant-reports/utilization/heatmap?${range}`, venue),
    readResult<{ rows: AttendanceRow[] }>(`/v1/merchant-reports/attendance?${range}`, venue),
    readResult<Liability>('/v1/merchant-reports/package-liability', venue),
    readJson<{ resources: Array<{ id: string; name: string }> }>('/v1/scheduling/resources', venue),
  ]);
  const failed = (status: number) => (
    <div className="empty">
      <b>{status === 403 ? common(locale).noAccessTitle : L('加载失败', "Couldn't load this")}</b>
      {status === 403 ? common(locale).noAccess : L('请刷新页面重试。', 'Reload to try again.')}
    </div>
  );
  const totals = revenueTotals(revenue.data?.rows ?? []);
  const map = heat.data ? heatRows(heat.data) : null;
  const names = new Map((resources?.resources ?? []).map((r) => [r.id, r.name]));
  const source = (s: string) => (s === 'front_desk' ? L('前台', 'Desk') : L('平台', 'App'));

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('报表', 'Reports')}</h1>
          <p>{venue.tenantName} · {from} {L('至', 'to')} {to}</p>
        </div>
        <form className="actions" method="get">
          <label className="sr-only" htmlFor="r-from">{L('开始日期', 'From')}</label>
          <input id="r-from" className="timeinput" type="date" name="from" defaultValue={from} required />
          <label className="sr-only" htmlFor="r-to">{L('结束日期', 'To')}</label>
          <input id="r-to" className="timeinput" type="date" name="to" defaultValue={to} required />
          <button type="submit" className="btn">{L('查询', 'Show')}</button>
        </form>
      </div>
      {clamped ? <p className="notice notice-warn">{L('日期范围无效（最多 366 天），已显示最近 30 天。', 'Invalid range (366 days at most); showing the last 30 days.')}</p> : null}

      <section className="panel" aria-labelledby="rv-h">
        <div className="actions spread">
          <h2 id="rv-h">{L('营收', 'Revenue')}</h2>
          {revenue.data ? <a className="btn" href={`/api/bff/merchant-reports/exports/revenue.csv?${range}`} download={`revenue-${from}-${to}.csv`}>{L('导出 CSV', 'Export CSV')}</a> : null}
        </div>
        {!revenue.data ? failed(revenue.status) : (
          <>
            <div className="stats">
              <div className="stat"><span>{L('收款', 'Gross')}</span><b className="num">{formatFen(totals.gross)}</b></div>
              <div className="stat"><span>{L('退款', 'Refunds')}</span><b className="num">{formatFen(totals.refund)}</b></div>
              <div className="stat"><span>{L('平台净收入', 'App net')}</span><b className="num">{formatFen(revenue.data.totals.platform)}</b></div>
              <div className="stat"><span>{L('前台净收入', 'Desk net')}</span><b className="num">{formatFen(revenue.data.totals.frontDesk)}</b></div>
            </div>
            {revenue.data.prepaid ? (
              <>
                <h3>{L('预付与核销', 'Prepaid')}</h3>
                <p className="sub">{L('充值是收到的现金；余额和课时消费是核销，不重复计入现金。上方营收只含订单。', 'Top-ups are cash received; card spending and sessions used are redemptions, not more cash. The figures above are orders only.')}</p>
                <div className="stats">
                  <div className="stat"><span>{L('实收现金', 'Cash received')}</span><b className="num">{formatFen(revenue.data.prepaid.cashReceivedFen)}</b></div>
                  <div className="stat"><span>{L('会员卡充值', 'Card top-ups')}</span><b className="num">{formatFen(revenue.data.prepaid.cardTopUpFen)}</b></div>
                  <div className="stat"><span>{L('余额消费', 'Card spent')}</span><b className="num">{formatFen(revenue.data.prepaid.cardRedeemedFen)}</b></div>
                  <div className="stat"><span>{L('余额调整', 'Adjustments')}</span><b className="num">{formatFen(revenue.data.prepaid.cardAdjustmentFen)}</b></div>
                  <div className="stat"><span>{L('核销课时', 'Sessions used')}</span><b className="num">{revenue.data.prepaid.packageSessionsRedeemed}</b></div>
                </div>
              </>
            ) : null}
            {revenue.data.rows.length === 0 ? <div className="empty"><b>{L('这段时间没有收款', 'No revenue in this range')}</b></div> : (
              <div className="sheet table-scroll">
                <table>
                  <thead><tr><th>{L('日期', 'Date')}</th><th>{L('来源', 'Source')}</th><th>{L('收款', 'Gross')}</th><th>{L('退款', 'Refunds')}</th><th>{L('净额', 'Net')}</th></tr></thead>
                  <tbody>
                    {revenue.data.rows.map((r) => (
                      <tr key={`${r.date}|${r.source}`}>
                        <td className="num">{r.date}</td>
                        <td><span className={`chip ${r.source === 'front_desk' ? 'chip-ok' : 'chip-plat'}`}>{source(r.source)}</span></td>
                        <td className="num">{formatFen(r.grossFen)}</td>
                        <td className="num">{formatFen(r.refundFen)}</td>
                        <td className="num">{formatFen(r.netFen)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="od-h">
        <h2 id="od-h">{L('订单与退款', 'Orders and refunds')}</h2>
        <p className="sub">{L('订单明细列表和单独发起退款没有商户端接口，需联系平台处理。前台可做的取消：在“前台”页的“按订单办理”输入预订编号，取消前会显示退款金额和去向。', 'There is no merchant API for an order list or a standalone refund; ask the platform. From the Front desk, "Work on one booking" cancels by booking id and shows the refund before you confirm.')}</p>
      </section>

      <section className="panel" aria-labelledby="ut-h">
        <h2 id="ut-h">{L('场地与教练利用率', 'Utilisation by hour')}</h2>
        <p className="sub">{L('每小时已订时长占可订时长的比例。', 'Booked share of open time in each hour.')}</p>
        {!map ? failed(heat.status) : map.rows.length === 0 ? <div className="empty"><b>{L('这段时间没有开放时段', 'No open hours in this range')}</b></div> : (
          <div className="sheet table-scroll">
            <table className="heat">
              <thead><tr><th scope="col">{L('资源', 'Resource')}</th>{map.hours.map((h) => <th key={h} scope="col" className="num">{String(h).padStart(2, '0')}</th>)}</tr></thead>
              <tbody>
                {map.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{names.get(r.id) ?? shortId(r.id)}</th>
                    {r.cells.map((c, i) => (
                      <td key={map.hours[i]} className="num" style={c === null ? { color: 'var(--ink-mute)' } : { background: `rgba(23, 50, 79, ${0.06 + c * 0.78})`, color: c > 0.45 ? '#fff' : 'var(--ink)' }}>
                        {c === null ? '—' : `${Math.round(c * 100)}%`}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="at-h">
        <h2 id="at-h">{L('班课出勤', 'Class attendance')}</h2>
        {!attendance.data ? failed(attendance.status) : attendance.data.rows.length === 0 ? <div className="empty"><b>{L('这段时间没有班课记录', 'No class sessions in this range')}</b></div> : (
          <div className="sheet table-scroll">
            <table>
              <thead><tr><th>{L('日期', 'Date')}</th><th>{L('课次', 'Sessions')}</th><th>{L('报名', 'Enrolled')}</th><th>{L('签到', 'Checked in')}</th><th>{L('缺席', 'Missed')}</th></tr></thead>
              <tbody>
                {attendance.data.rows.map((r) => (
                  <tr key={r.date}><td className="num">{r.date}</td><td className="num">{r.sessionsCount}</td><td className="num">{r.enrolledCount}</td><td className="num">{r.checkinsCount}</td><td className="num">{r.missedCount}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="li-h">
        <h2 id="li-h">{L('未消课包', 'Unused packages')}</h2>
        {!liability.data ? failed(liability.status) : (
          <div className="stats">
            <div className="stat"><span>{L('有效课包', 'Active packages')}</span><b className="num">{liability.data.memberPackagesActive}</b></div>
            <div className="stat"><span>{L('剩余次数', 'Sessions left')}</span><b className="num">{liability.data.sessionsOutstanding}</b></div>
            <div className="stat"><span>{L('对应金额', 'Value')}</span><b className="num">{formatFen(liability.data.displayValueFen)}</b></div>
            <div className="stat"><span>{L('截至', 'As of')}</span><b className="num">{liability.data.asOf}</b></div>
          </div>
        )}
      </section>
    </>
  );
}
