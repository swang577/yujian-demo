'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { bff } from '@/lib/bff-client';
import { fmt, type Locale } from '@/lib/i18n';
import { formatFen } from '@/lib/money';
import { useAction } from '@/lib/use-action';
import { actionsFor, filled, whenText, type Game, type RosterRow } from '../lib/games';
import { localStamp } from '../lib/tournaments';
import { BulkInvite } from './bulk-invite';
import { gameMessages } from '../messages';
import { statusChip } from './game-list';

type Pending = { kind: 'cancel' } | { kind: 'complete' } | { kind: 'delete' } | { kind: 'remove'; row: RosterRow };

export function GameDetail({ locale, game, roster, canManage, venueName, resultsHref }: { resultsHref?: string; locale: Locale; game: Game; roster: RosterRow[]; canManage: boolean; venueName: string }) {
  const m = gameMessages(locale);
  const router = useRouter();
  const action = useAction();
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const can = actionsFor(game);
  const count = filled(game);
  const [tone, status] = statusChip(game);
  const needsReason = pending !== null && (pending.kind === 'cancel' || pending.kind === 'remove');

  const done = (text: string) => {
    setPending(null);
    setNotice(text);
    router.refresh();
  };
  const ask = (next: Pending) => {
    action.clear();
    setReason('');
    setNotice('');
    setPending(next);
  };

  async function publish() {
    setNotice('');
    const ok = await action.run(`publish ${game.id}`, (key) => bff('POST', `events/manage/${game.id}/publish`, { idempotencyKey: key }));
    if (ok) done(m.publishedDone);
  }

  async function confirm() {
    if (!pending) return;
    if (pending.kind === 'delete') {
      const gone = await action.run(`delete ${game.id}`, (key) => bff('DELETE', `events/manage/${game.id}`, { idempotencyKey: key }));
      if (gone) {
        setPending(null);
        router.push('/events');
        router.refresh();
      }
      return;
    }
    const path = pending.kind === 'remove' ? `events/manage/entries/${pending.row.entryId}/remove` : `events/manage/${game.id}/${pending.kind}`;
    const body = pending.kind === 'complete' ? undefined : { reason: reason.trim() };
    const ok = await action.run(`${path} ${JSON.stringify(body ?? {})}`, (key) => bff<{ refundFen?: number } | undefined>('POST', path, { body, idempotencyKey: key }));
    if (!ok) return;
    const refunded = pending.kind === 'remove' && ok.value?.refundFen ? fmt(m.refundStarted, { amount: formatFen(ok.value.refundFen) }) : '';
    done((pending.kind === 'cancel' ? m.cancelDone : pending.kind === 'complete' ? m.completeDone : m.removeDone) + refunded);
  }

  const who = (row: RosterRow) => (row.players && row.players.length > 1 ? row.players.map((p) => p.name || m.pendingPartner).join(' / ') : row.name);
  const title = !pending ? '' : pending.kind === 'cancel' ? m.cancelTitle : pending.kind === 'complete' ? m.completeTitle : pending.kind === 'delete' ? m.deleteTitle : fmt(m.removeTitle, { name: who(pending.row) });
  // money the confirm step is about to send back: what the roster says has been paid
  const paidFen = (rows: RosterRow[]) => rows.reduce((sum, r) => sum + (r.paymentState === 'paid' ? (r.feeFen ?? 0) : 0), 0);
  const owed = pending?.kind === 'cancel' ? paidFen(roster) : pending?.kind === 'remove' ? paidFen([pending.row]) : 0;
  const body = [
    pending?.kind === 'cancel' ? m.cancelBody : pending?.kind === 'complete' ? m.completeBody : pending?.kind === 'delete' ? m.deleteBody : m.removeBody,
    pending?.kind === 'cancel' || pending?.kind === 'remove' ? (owed ? fmt(m.refundWarn, { amount: formatFen(owed) }) : m.noPaid) : '',
  ].filter(Boolean).join(' ');
  const confirmLabel = pending?.kind === 'cancel' ? m.cancel : pending?.kind === 'complete' ? m.complete : pending?.kind === 'delete' ? m.delete : m.remove;
  const rowStatus = (row: RosterRow) =>
    row.status === 'confirmed' ? m.confirmed : row.status === 'waitlisted' ? fmt(m.waitlisted, { n: row.queuePosition ?? '' }) : row.status === 'invited' ? m.invited : row.status === 'pending_payment' ? m.awaitingPay : row.status === 'offered' ? m.offered : m.other;
  const tournament = game.kind === 'tournament';
  // roster by division: the server orders it that way, a heading per division keeps it readable
  const groups = game.divisions.map((d) => ({ division: d, rows: roster.filter((row) => row.divisionId === d.id) })).filter((g) => g.rows.length > 0);

  return (
    <>
      <p>
        <Link href="/events">← {m.back}</Link>
      </p>
      <div className="pagehead">
        <div>
          <h1>{game.title}</h1>
          <p>
            {[m[game.kind ?? 'game'], m[game.sportId], whenText(game, locale), venueName, `${m.creator}: ${m[game.creatorType]}`].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className={`chip ${tone}`}>{m[status]}</span>
      </div>
      <div aria-live="polite">{notice ? <p className="notice notice-ok">{notice}</p> : null}</div>
      {game.cancelReason ? (
        <p className="notice notice-warn">
          {m.reason}: {game.cancelReason}
        </p>
      ) : null}
      {game.description ? <p className="prose">{game.description}</p> : null}
      {canManage && (can.publish || can.cancel || can.complete || can.edit || can.delete) ? (
        <div className="toolbar">
          {can.edit ? (
            <Link className="btn" href={`/events/${game.id}/edit`}>
              {m.edit}
            </Link>
          ) : null}
          {can.bulk ? <BulkInvite locale={locale} eventId={game.id} divisions={game.divisions} /> : null}
          {can.publish ? (
            <button type="button" className="btn btn-primary" disabled={action.busy} onClick={publish}>
              {m.publish}
            </button>
          ) : null}
          {can.complete ? (
            <button type="button" className="btn" onClick={() => ask({ kind: 'complete' })}>
              {m.complete}
            </button>
          ) : null}
          {can.delete ? (
            <button type="button" className="btn btn-danger" onClick={() => ask({ kind: 'delete' })}>
              {m.delete}
            </button>
          ) : null}
          {can.cancel ? (
            <button type="button" className="btn btn-danger" onClick={() => ask({ kind: 'cancel' })}>
              {m.cancel}
            </button>
          ) : null}
        </div>
      ) : null}
      {action.error && !pending ? <ErrorNotice error={action.error} locale={locale} /> : null}
      {resultsHref ? (
        <p>
          <Link className="btn" href={resultsHref}>
            {m.results}
          </Link>
        </p>
      ) : null}
      {tournament ? (
        <section aria-labelledby="div-h">
          <h2 id="div-h">{m.divisions}</h2>
          <p className="help-text">
            {[game.signupOpensAt && game.signupClosesAt ? `${localStamp(game.signupOpensAt).replace('T', ' ')} – ${localStamp(game.signupClosesAt).replace('T', ' ')}` : '', fmt(m.cutoffShort, { n: game.refundCutoffHours ?? 24 })].filter(Boolean).join(' · ')}
          </p>
          <div className="sheet table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{m.divisionName}</th>
                  <th scope="col">{m.type}</th>
                  <th scope="col">{m.filled}</th>
                  <th scope="col">{m.payment}</th>
                </tr>
              </thead>
              <tbody>
                {game.divisions.map((d) => (
                  <tr key={d.id}>
                    <th scope="row">{d.name}</th>
                    <td>{[m[d.discipline], m[d.genderRule], d.entryUnit === 'pair' ? m.unitPair : ''].filter(Boolean).join(' · ')}</td>
                    <td className="num">
                      {d.takenCount}/{d.capacity}
                      {d.waitlistCount ? <div className="help-text">{fmt(m.waiting, { n: d.waitlistCount })}</div> : null}
                    </td>
                    <td className="num">{d.feeFen ? formatFen(d.feeFen) : m.free}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      <section aria-labelledby="roster-h">
        <h2 id="roster-h">
          {m.roster}{' '}
          <span className="num">
            {count.taken}/{count.capacity}
          </span>
        </h2>
        <div className="sheet table-scroll">
          {roster.length === 0 ? (
            <div className="empty">{game.status === 'draft' ? m.rosterDraft : m.rosterEmpty}</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{m.member}</th>
                  <th scope="col">{m.sexAge}</th>
                  <th scope="col">{m.phone}</th>
                  <th scope="col">{m.status}</th>
                  <th scope="col">{m.payment}</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {groups.map(({ division, rows }) => (
                  <Fragment key={division.id}>
                    {tournament ? (
                      <tr className="group">
                        <th scope="rowgroup" colSpan={6}>
                          {division.name}
                        </th>
                      </tr>
                    ) : null}
                    {rows.map((row) => {
                      const people = row.players?.length ? row.players : [row];
                      return (
                        <tr key={row.entryId}>
                          <th scope="row">
                            {who(row)}
                            {row.source === 'club' ? <div className="help-text">{m.sourceClub}</div> : null}
                          </th>
                          <td>{people.map((p) => [m[p.sex], p.age].filter((v) => v !== null).join(' · ')).join(' / ')}</td>
                          <td className="num">{people.map((p) => p.guardianPhoneMasked ?? '—').join(' / ')}</td>
                          <td>
                            <span className={`chip ${row.status === 'confirmed' ? 'chip-ok' : 'chip-warn'}`}>{rowStatus(row)}</span>
                          </td>
                          <td>
                            {row.paymentState === 'paid' || row.paymentState === 'unpaid' ? (
                              <span className={`chip ${row.paymentState === 'paid' ? 'chip-ok' : 'chip-warn'}`}>
                                {m[row.paymentState]} {formatFen(row.feeFen ?? 0)}
                              </span>
                            ) : (
                              <span className="chip chip-mute">{m.free}</span>
                            )}
                          </td>
                          <td>
                            {canManage && can.remove ? (
                              <button type="button" className="btn btn-sm" aria-label={`${m.remove} ${who(row)}`} onClick={() => ask({ kind: 'remove', row })}>
                                {m.remove}
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <ConfirmDialog
        locale={locale}
        open={pending !== null}
        title={title}
        confirmLabel={confirmLabel}
        danger={pending?.kind !== 'complete'}
        busy={action.busy}
        disabled={needsReason && reason.trim().length < 2}
        error={pending ? action.error : null}
        onConfirm={confirm}
        onClose={() => {
          setPending(null);
          action.clear();
        }}
      >
        <p>{body}</p>
        {needsReason ? (
          <label className="field">
            <span>{m.reason}</span>
            <textarea rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
            <small className="help-text">{m.errReason}</small>
          </label>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
