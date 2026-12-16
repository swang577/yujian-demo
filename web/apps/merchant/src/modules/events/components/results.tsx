'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError, bff } from '@/lib/bff-client';
import { fmt, type Locale } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { Game, RosterRow } from '../lib/games';
import {
  defaultPlayedAt,
  draftFromMatch,
  emptyDraft,
  entrants,
  matchBody,
  matchProblems,
  oddScore,
  scoreText,
  type Match,
  type MatchDraft,
  type MatchProblem,
  type Recorded,
  type Side,
} from '../lib/results';
import { gameMessages, type GameMessages } from '../messages';

const PROBLEM: Record<MatchProblem, keyof GameMessages> = { sides: 'errSides', score: 'errScore', winner: 'errWinner', playedAt: 'errPlayedAt' };

/**
 * Result entry for a rated event. Every write that moves ratings is confirmed first; the changes shown are
 * the server's. A VERSION_CONFLICT reloads the page data instead of overwriting.
 */
export function Results({ locale, game, roster, matches, canCorrect }: { locale: Locale; game: Game; roster: RosterRow[]; matches: Match[]; canCorrect: boolean }) {
  const m = gameMessages(locale);
  const router = useRouter();
  const action = useAction();
  const fresh = (divisionId: string, round = '') => emptyDraft(divisionId, defaultPlayedAt(game.startsAt, game.endsAt), game.sportId, round);
  const [draft, setDraft] = useState<MatchDraft>(() => fresh(game.divisions[0]?.id ?? ''));
  const [editing, setEditing] = useState<Match | null>(null);
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<MatchProblem[]>([]);
  const [asking, setAsking] = useState<'save' | 'saveNext' | null>(null);
  const [voiding, setVoiding] = useState<Match | null>(null);
  const [notice, setNotice] = useState('');
  const [changes, setChanges] = useState<Recorded['changes']>([]);

  const division = game.divisions.find((d) => d.id === draft.divisionId);
  const discipline = division?.discipline ?? editing?.discipline ?? 'singles';
  const size = discipline === 'doubles' ? 2 : 1;
  const people = entrants(roster, draft.divisionId);
  const names = new Map(roster.flatMap((r) => r.players ?? []).map((p) => [p.memberId ?? '', p.name]));
  for (const match of matches) for (const p of match.players) names.set(p.memberId, p.name);
  const nameOf = (id: string) => names.get(id) || '—';
  const sides = (match: { sideA: string[]; sideB: string[] }) => `${match.sideA.map(nameOf).join(' / ')} vs ${match.sideB.map(nameOf).join(' / ')}`;
  const divisionName = (id: string | null) => game.divisions.find((d) => d.id === id)?.name ?? '';
  const set = (patch: Partial<MatchDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const body = asking || draft.winner ? matchBody({ ...draft, playedAt: draft.playedAt || '2000-01-01T00:00' }, discipline) : null;
  const odd = body ? oddScore(game.sportId, draft.outcome, draft.winner, body.scores) : false;
  const reasonShort = reason.trim().length < 4;

  function start(match: Match) {
    action.clear();
    setNotice('');
    setChanges([]);
    setProblems([]);
    setReason('');
    setEditing(match);
    setDraft(draftFromMatch(match, game.sportId));
  }
  function stop() {
    setEditing(null);
    setReason('');
    setDraft(fresh(game.divisions[0]?.id ?? ''));
  }

  function ask(e: FormEvent, next: 'save' | 'saveNext') {
    e.preventDefault();
    action.clear();
    setNotice('');
    const found = matchProblems(draft, discipline);
    setProblems(found);
    if (found.length === 0) setAsking(next);
  }

  /** Someone else changed the match: load the latest and let the user decide again. */
  function conflict(error: unknown) {
    if (!(error instanceof ApiError) || error.code !== 'VERSION_CONFLICT') return;
    setAsking(null);
    setVoiding(null);
    action.clear();
    stop();
    setNotice(m.reloaded);
    router.refresh();
  }

  async function write<T>(signature: string, send: (key: string) => Promise<T>) {
    return action.run(signature, async (key) => {
      try {
        return await send(key);
      } catch (error) {
        // handled after `run` has settled, so its error state does not come back
        queueMicrotask(() => conflict(error));
        throw error;
      }
    });
  }

  async function save() {
    const payload = matchBody(draft, discipline);
    const target = editing;
    const full = target ? { ...payload, version: target.version, reason: reason.trim() } : { eventId: game.id, ...payload };
    const ok = await write(`${target?.id ?? 'new'} ${JSON.stringify(full)}`, (key) =>
      bff<Recorded>(target ? 'PUT' : 'POST', target ? `rankings/manage/matches/${target.id}` : 'rankings/manage/matches', { body: full, idempotencyKey: key }),
    );
    if (!ok) return;
    const next = asking === 'saveNext';
    setAsking(null);
    setChanges(ok.value.changes ?? []);
    setNotice(m.saved);
    setEditing(null);
    setReason('');
    setDraft(fresh(draft.divisionId, next ? draft.roundLabel : ''));
    router.refresh();
  }

  async function voidMatch() {
    if (!voiding) return;
    const full = { version: voiding.version, reason: reason.trim() };
    const ok = await write(`void ${voiding.id} ${JSON.stringify(full)}`, (key) => bff<Recorded>('POST', `rankings/manage/matches/${voiding.id}/void`, { body: full, idempotencyKey: key }));
    if (!ok) return;
    setVoiding(null);
    setReason('');
    setChanges([]);
    setNotice(m.saved);
    router.refresh();
  }

  const playerSelect = (side: Side, index: number) => {
    const key = side === 'a' ? 'sideA' : 'sideB';
    const label = fmt(m.playerN, { side: side === 'a' ? m.sideA : m.sideB, n: index + 1 });
    return (
      <label key={`${side}${index}`} className="field">
        <span>{label}</span>
        <select
          value={draft[key][index]}
          onChange={(e) => {
            const next = [...draft[key]] as [string, string];
            next[index] = e.target.value;
            set({ [key]: next });
          }}
        >
          <option value="">{m.choose}</option>
          {people.map((p) => (
            <option key={p.memberId} value={p.memberId}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    );
  };
  const summary = body ? `${sides(body)} · ${body.outcome === 'walkover' ? m.walkover : scoreText(body.scores)} · ${m.winner}: ${body[body.winner === 'a' ? 'sideA' : 'sideB'].map(nameOf).join(' / ')}` : '';

  return (
    <>
      <p className="help-text">{m.resultsNote}</p>
      <div aria-live="polite">
        {notice ? <p className={`notice ${notice === m.reloaded ? 'notice-warn' : 'notice-ok'}`}>{notice}</p> : null}
        {changes.length ? (
          <div className="sheet table-scroll">
            <table aria-label={m.changes}>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.memberId}>
                    <th scope="row">{nameOf(c.memberId)}</th>
                    <td className="num">
                      {Math.round(c.before)} → {Math.round(c.after)} ({c.delta > 0 ? '+' : ''}
                      {Math.round(c.delta)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      <form className="panel" noValidate aria-label={editing ? m.correctTitle : m.recordTitle} onSubmit={(e) => ask(e, editing ? 'save' : 'saveNext')}>
        <h2>{editing ? m.correctTitle : m.recordTitle}</h2>
        <div className="field-row">
          <label className="field">
            <span>{m.bulkDivision}</span>
            <select value={draft.divisionId} onChange={(e) => set({ divisionId: e.target.value, sideA: ['', ''], sideB: ['', ''] })}>
              {game.divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{m.round}</span>
            <input maxLength={40} value={draft.roundLabel} onChange={(e) => set({ roundLabel: e.target.value })} />
          </label>
          <label className="field">
            <span>{m.playedAt}</span>
            <input type="datetime-local" value={draft.playedAt} onChange={(e) => set({ playedAt: e.target.value })} />
          </label>
        </div>
        {people.length < size * 2 ? <p className="notice notice-info">{m.noEntrants}</p> : null}
        {(['a', 'b'] as const).map((side) => (
          <div key={side} className="field-row">
            {Array.from({ length: size }, (_, i) => playerSelect(side, i))}
          </div>
        ))}
        <div className="field-row">
          <label className="field">
            <span>{m.outcome}</span>
            <select value={draft.outcome} onChange={(e) => set({ outcome: e.target.value as MatchDraft['outcome'] })}>
              {(['played', 'walkover', 'retired'] as const).map((o) => (
                <option key={o} value={o}>
                  {m[o]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{m.winner}</span>
            <select value={draft.winner} onChange={(e) => set({ winner: e.target.value as MatchDraft['winner'] })}>
              <option value="">{m.choose}</option>
              <option value="a">{m.sideA}</option>
              <option value="b">{m.sideB}</option>
            </select>
          </label>
        </div>
        {draft.outcome === 'walkover'
          ? null
          : draft.scores.map((pair, i) => (
              <fieldset key={i} className="score-row">
                <legend>{fmt(m.gameN, { n: i + 1 })}</legend>
                {([0, 1] as const).map((j) => (
                  <input
                    key={j}
                    inputMode="numeric"
                    maxLength={2}
                    aria-label={`${fmt(m.gameN, { n: i + 1 })} ${j === 0 ? m.sideA : m.sideB}`}
                    value={pair[j]}
                    onChange={(e) => {
                      const scores = draft.scores.map((p) => [...p] as [string, string]);
                      scores[i]![j] = e.target.value.replace(/\D/g, '');
                      set({ scores });
                    }}
                  />
                ))}
              </fieldset>
            ))}
        {editing ? (
          <label className="field">
            <span>{m.matchReason}</span>
            <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        ) : null}
        {odd ? <p className="notice notice-warn">{m.scoreWarn}</p> : null}
        {problems.length ? (
          <p className="notice notice-err" role="alert">
            {problems.map((p) => m[PROBLEM[p]]).join('；')}
          </p>
        ) : null}
        {action.error && !asking && !voiding ? <ErrorNotice error={action.error} locale={locale} /> : null}
        <p className="toolbar">
          {editing ? (
            <>
              <button type="submit" className="btn btn-primary" disabled={reasonShort}>
                {m.saveCorrect}
              </button>
              <button type="button" className="btn" onClick={stop}>
                {m.cancelEdit}
              </button>
            </>
          ) : (
            <>
              <button type="submit" className="btn btn-primary">
                {m.saveNext}
              </button>
              <button type="button" className="btn" onClick={(e) => ask(e, 'save')}>
                {m.save}
              </button>
            </>
          )}
        </p>
      </form>

      <section aria-labelledby="matches-h">
        <h2 id="matches-h">{fmt(m.matches, { n: matches.filter((x) => x.status === 'recorded').length })}</h2>
        <div className="sheet table-scroll">
          {matches.length === 0 ? (
            <div className="empty">{m.noMatches}</div>
          ) : (
            <table>
              <tbody>
                {matches.map((match) => (
                  <tr key={match.id}>
                    <th scope="row">
                      {sides(match)}
                      <div className="help-text">{[divisionName(match.divisionId), match.roundLabel].filter(Boolean).join(' · ')}</div>
                      {match.revisions.length ? (
                        <details>
                          <summary>{fmt(m.revisionsN, { n: match.revisions.length })}</summary>
                          {match.revisions.map((r) => (
                            <div key={r.version} className="help-text">
                              {r.createdAt.slice(0, 10)} · {r.reason} · {scoreText(r.before.scores)}
                            </div>
                          ))}
                        </details>
                      ) : null}
                    </th>
                    <td className="num">
                      {match.outcome === 'walkover' ? m.walkover : scoreText(match.scores)}
                      <div className="help-text">
                        {(match.winner === 'a' ? match.sideA : match.sideB).map(nameOf).join(' / ')} {m.winnerMark}
                      </div>
                    </td>
                    <td>
                      {match.status === 'voided' ? (
                        <span className="chip chip-mute">{m.voided}</span>
                      ) : canCorrect ? (
                        <>
                          <button type="button" className="btn btn-sm" aria-label={`${m.correct} ${sides(match)}`} onClick={() => start(match)}>
                            {m.correct}
                          </button>{' '}
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`${m.voidMatch} ${sides(match)}`}
                            onClick={() => {
                              action.clear();
                              setNotice('');
                              setReason('');
                              setVoiding(match);
                            }}
                          >
                            {m.voidMatch}
                          </button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {canCorrect ? <Placements locale={locale} game={game} roster={roster} /> : null}

      <ConfirmDialog
        locale={locale}
        open={asking !== null}
        title={editing ? m.confirmCorrect : m.confirmRecord}
        confirmLabel={m.confirmSave}
        busy={action.busy}
        error={asking ? action.error : null}
        onConfirm={save}
        onClose={() => {
          setAsking(null);
          action.clear();
        }}
      >
        <p>
          <b>{summary}</b>
        </p>
        <p>{editing ? m.confirmCorrectBody : m.confirmRecordBody}</p>
        {odd ? <p className="notice notice-warn">{m.scoreWarn}</p> : null}
      </ConfirmDialog>
      <ConfirmDialog
        locale={locale}
        open={voiding !== null}
        title={m.voidTitle}
        confirmLabel={m.voidMatch}
        danger
        busy={action.busy}
        disabled={reasonShort}
        error={voiding ? action.error : null}
        onConfirm={voidMatch}
        onClose={() => {
          setVoiding(null);
          setReason('');
          action.clear();
        }}
      >
        <p>{voiding ? sides(voiding) : ''}</p>
        <p>{m.voidBody}</p>
        <label className="field">
          <span>{m.matchReason}</span>
          <textarea rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </ConfirmDialog>
    </>
  );
}

/** Final places of one division, for display only. */
function Placements({ locale, game, roster }: { locale: Locale; game: Game; roster: RosterRow[] }) {
  const m = gameMessages(locale);
  const router = useRouter();
  const action = useAction();
  const [divisionId, setDivisionId] = useState(game.divisions[0]?.id ?? '');
  const [places, setPlaces] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState(false);
  const [saved, setSaved] = useState(false);
  const rows = roster.filter((r) => r.divisionId === divisionId && r.status === 'confirmed');
  const placements = rows.flatMap((r) => {
    const placement = Number(places[r.entryId]);
    return Number.isInteger(placement) && placement >= 1 && placement <= 64 ? [{ entryId: r.entryId, placement }] : [];
  });
  const who = (r: RosterRow) => r.players?.map((p) => p.name).join(' / ') || r.name;

  async function save() {
    const path = `rankings/manage/events/${game.id}/divisions/${divisionId}/placements`;
    const ok = await action.run(`${path} ${JSON.stringify(placements)}`, (key) => bff('PUT', path, { body: { placements }, idempotencyKey: key }));
    if (!ok) return;
    setAsking(false);
    setSaved(true);
    router.refresh();
  }

  return (
    <section aria-labelledby="places-h">
      <h2 id="places-h">{m.placements}</h2>
      <p className="help-text">{m.placementsNote}</p>
      <label className="field">
        <span>{m.bulkDivision}</span>
        <select
          value={divisionId}
          onChange={(e) => {
            setDivisionId(e.target.value);
            setPlaces({});
            setSaved(false);
          }}
        >
          {game.divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      {rows.map((r) => (
        <label key={r.entryId} className="field field-inline">
          <span>{fmt(m.placementOf, { name: who(r) })}</span>
          <input
            inputMode="numeric"
            maxLength={2}
            value={places[r.entryId] ?? ''}
            onChange={(e) => {
              setSaved(false);
              setPlaces((p) => ({ ...p, [r.entryId]: e.target.value.replace(/\D/g, '') }));
            }}
          />
        </label>
      ))}
      <div aria-live="polite">{saved ? <p className="notice notice-ok">{m.saved}</p> : null}</div>
      <button type="button" className="btn" disabled={placements.length === 0} onClick={() => (action.clear(), setSaved(false), setAsking(true))}>
        {m.savePlacements}
      </button>
      <ConfirmDialog
        locale={locale}
        open={asking}
        title={m.savePlacements}
        confirmLabel={m.confirmSave}
        busy={action.busy}
        error={asking ? action.error : null}
        onConfirm={save}
        onClose={() => {
          setAsking(false);
          action.clear();
        }}
      >
        <p>{fmt(m.confirmPlacements, { n: placements.length })}</p>
      </ConfirmDialog>
    </section>
  );
}
