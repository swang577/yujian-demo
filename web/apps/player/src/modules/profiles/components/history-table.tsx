import type { Translate } from '@/lib/i18n';
import type { HistoryPoint } from '../lib/types';

/** One entry per write; periods repeat within a month (gap G5), so rows carry a sequence number and run newest first. */
export function HistoryTable({ caption, unit, points, t }: { caption: string; unit: string; points: HistoryPoint[]; t: Translate }) {
  const rows = points.map((p, i) => ({ n: i + 1, period: p.period, value: p.valueCm ?? p.valueKg })).reverse();
  return (
    <table className="histable">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">{t('body.history.period')}</th>
          <th scope="col" className="num">
            {unit}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={3} className="muted">
              {t('body.history.empty')}
            </td>
          </tr>
        ) : (
          rows.map((r) => (
            <tr key={r.n}>
              <td className="num">{r.n}</td>
              <td className="num">{r.period}</td>
              <td className="num">{r.value ?? '–'}</td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}
