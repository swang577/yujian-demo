import type { Translate } from '@/lib/i18n';
import { deltaText } from '../lib/query';
import type { BoardRow } from '../lib/types';

/** 名次 · 选手 · 俱乐部 · 城市 · 积分 · 近30天 · 场次; the family's rows are highlighted and labelled. */
export function BoardTable({ rows, mine, t, label }: { rows: BoardRow[]; mine: ReadonlySet<string>; t: Translate; label: string }) {
  return (
    <div className="tw">
      <table className="ev-table rk-table" aria-label={label}>
        <thead>
          <tr>
            {(['rank', 'player', 'club', 'city', 'rating', 'delta', 'matches'] as const).map((col) => (
              <th key={col} scope="col" className={col === 'club' || col === 'city' ? 'rk-wide' : undefined}>
                {t(`rk.col.${col}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.code || row.rank} className={mine.has(row.code) ? 'rk-mine' : undefined}>
              <td className="num">{row.rank}</td>
              <th scope="row">
                {row.name}
                {mine.has(row.code) ? <span className="tag">{t('rk.mine.tag')}</span> : null}
                <small className="rk-narrow">{[row.club, row.cityName].filter(Boolean).join(' · ')}</small>
              </th>
              <td className="rk-wide">{row.club ?? '—'}</td>
              <td className="rk-wide">{row.cityName ?? '—'}</td>
              <td className="num">{row.rating}</td>
              <td className="num">{deltaText(row.delta30d)}</td>
              <td className="num">{row.matches}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
