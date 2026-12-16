import type { Locale, Translate } from '@/lib/i18n';
import type { EventResultsData, ResultMatch } from '../lib/types';

const score = (match: ResultMatch) => match.scores.map(([a, b]) => `${a}:${b}`).join('  ');

/** 成绩: places, then matches by round. Names arrive already masked by the server (R13). */
export function EventResults({ results, divisions, t }: { results: EventResultsData; divisions: Array<{ id: string; name: string }>; t: Translate; locale: Locale }) {
  const nameOf = (id: string | null) => divisions.find((d) => d.id === id)?.name ?? '';
  return (
    <div className="sec" id="results">
      <h2>{t('ev.results')}</h2>
      {results.matches.length === 0 && results.placements.length === 0 ? <p className="soft">{t('rk.results.none')}</p> : null}
      {results.placements.map((place) => (
        <div key={`${place.divisionId}:${place.placement}:${place.names.join()}`} className="src">
          <b>
            {place.divisionName} · {t('rk.place', { n: place.placement })}
          </b>
          <span>{place.names.join(' / ')}</span>
        </div>
      ))}
      {results.matches.map((match) => (
        <div key={match.id} className="rk-match">
          <span className="soft">{[nameOf(match.divisionId), match.roundLabel].filter(Boolean).join(' · ')}</span>
          {(['a', 'b'] as const).map((side) => (
            <span key={side} className={match.winner === side ? 'won' : undefined}>
              {(side === 'a' ? match.sideA : match.sideB).join(' / ')}
              {match.winner === side ? ` · ${t('rk.won')}` : ''}
            </span>
          ))}
          <b className="num">{match.outcome === 'walkover' ? t('rk.walkover') : [score(match), match.outcome === 'retired' ? t('rk.retired') : ''].filter(Boolean).join(' · ')}</b>
        </div>
      ))}
    </div>
  );
}
