'use client';

import { useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { addDays, formatDateLabel, todayShanghai } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import { recordsApi, type Counts } from '../lib/api';

const COLS: Array<[keyof Counts, string, string]> = [
  ['appBookings', '线上预约', 'App'],
  ['deskBookings', '前台预约', 'Desk'],
  ['classEnrollments', '班课报名', 'Class'],
  ['checkIns', '签到', 'Check-ins'],
  ['cancellations', '取消', 'Cancels'],
  ['noShows', '爽约', 'No-shows'],
  ['activeUsers', '活跃客户', 'Active'],
];

export function DailyDashboard({ locale, api = recordsApi }: { locale: Locale; api?: Pick<typeof recordsApi, 'dashboard'> }) {
  const L = pick(locale);
  const [days, setDays] = useState(7);
  const to = todayShanghai();
  const from = addDays(to, 1 - days);
  const data = useLoad(`${from}|${to}`, () => api.dashboard(from, to));

  return (
    <section className="panel" aria-labelledby="db-h">
      <h2 id="db-h">{L('每日数据', 'Daily numbers')}</h2>
      <div className="seg" role="group" aria-label={L('时间范围', 'Range')}>
        {[7, 30, 90].map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}>{L(`近 ${n} 天`, `${n} days`)}</button>)}
      </div>
      <LoadState locale={locale} loading={data.loading} error={data.error} onRetry={data.reload} has={data.data !== null} />
      {data.data ? (
        <div className="sheet table-scroll" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table>
            <thead><tr><th>{L('日期', 'Date')}</th>{COLS.map(([k, zh, en]) => <th key={k}>{L(zh, en)}</th>)}</tr></thead>
            <tbody>
              <tr><th scope="row">{L('合计', 'Total')}</th>{COLS.map(([k]) => <td key={k} className="num"><b>{data.data!.totals[k]}</b></td>)}</tr>
              {[...data.data.days].reverse().map((d) => (
                <tr key={d.date}><th scope="row">{formatDateLabel(d.date, locale)}</th>{COLS.map(([k]) => <td key={k} className="num">{d[k]}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

export function Exports({ locale, api = recordsApi }: { locale: Locale; api?: Pick<typeof recordsApi, 'download'> }) {
  const L = pick(locale);
  const today = todayShanghai();
  const [kind, setKind] = useState<'bookings' | 'lesson-deductions'>('bookings');
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(today);
  const act = useAction();
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const valid = span >= 0 && span < 92;
  const get = (format: 'csv' | 'xlsx') => void act.run(`${kind}|${from}|${to}|${format}`, () => api.download(`venue-records/exports/${kind}?from=${from}&to=${to}&format=${format}`, `${kind}-${from}-${to}.${format}`));

  return (
    <section className="panel" aria-labelledby="ex-h">
      <h2 id="ex-h">{L('导出记录', 'Exports')}</h2>
      <p className="sub">{L('最多 92 天。手机号已打码，导出会留存记录。', 'Up to 92 days. Phones are masked; exports are logged.')}</p>
      <div className="field-row">
        <label className="field"><span>{L('内容', 'Data')}</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="bookings">{L('预约记录', 'Bookings')}</option>
            <option value="lesson-deductions">{L('课时扣减', 'Package ledger')}</option>
          </select>
        </label>
        <label className="field"><span>{L('开始', 'From')}</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span>{L('结束', 'To')}</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {!valid ? <p className="notice notice-warn">{L('请选择 92 天以内的范围。', 'Pick a range of up to 92 days.')}</p> : null}
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={!valid || act.busy} onClick={() => get('xlsx')}>{L('导出 Excel', 'Excel')}</button>
        <button type="button" className="btn" disabled={!valid || act.busy} onClick={() => get('csv')}>{L('导出 CSV', 'CSV')}</button>
      </div>
      {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
    </section>
  );
}
