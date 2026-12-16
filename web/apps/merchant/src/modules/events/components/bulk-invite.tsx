'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { bff } from '@/lib/bff-client';
import { describeError } from '@/lib/errors';
import { common, fmt, type Locale } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { BulkResult, Division, Student } from '../lib/games';
import { gameMessages } from '../messages';

type Row = { divisionId: string; memberId: string; partnerMemberId?: string };
const MAX_ROWS = 50;

/** 批量报名学员: it only invites, and every row succeeds or fails on its own. */
export function BulkInvite({ locale, eventId, divisions }: { locale: Locale; eventId: string; divisions: Division[] }) {
  const m = gameMessages(locale);
  const router = useRouter();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState<{ available: boolean; items: Student[] } | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [divisionId, setDivisionId] = useState(divisions[0]?.id ?? '');
  const [picked, setPicked] = useState<string[]>([]);
  const [pairs, setPairs] = useState<Array<[string, string]>>([]);
  const [pair, setPair] = useState<[string, string]>(['', '']);
  const [results, setResults] = useState<BulkResult[] | null>(null);
  const isPair = divisions.find((d) => d.id === divisionId)?.entryUnit === 'pair';
  const name = (id: string) => students?.items.find((s) => s.memberId === id)?.name ?? '';
  const rows: Row[] = isPair ? pairs.map(([memberId, partnerMemberId]) => ({ divisionId, memberId, partnerMemberId })) : picked.map((memberId) => ({ divisionId, memberId }));

  const reset = () => {
    setPicked([]);
    setPairs([]);
    setPair(['', '']);
    setResults(null);
    action.clear();
  };

  async function show() {
    reset();
    setOpen(true);
    setLoadError(null);
    try {
      setStudents(await bff<{ available: boolean; items: Student[] }>('GET', 'events/manage/students'));
    } catch (error) {
      setLoadError(error);
    }
  }

  async function send() {
    const body = { rows };
    const ok = await action.run(`${eventId} ${JSON.stringify(body)}`, (key) => bff<{ results: BulkResult[] }>('POST', `events/manage/${eventId}/bulk-registrations`, { body, idempotencyKey: key }));
    if (ok) {
      setResults(ok.value.results);
      router.refresh();
    }
  }

  const none = students !== null && (!students.available || students.items.length === 0);
  const label = (s: Student) => [s.name, m[s.sex], s.age, s.consentRequired ? m.consentNeeded : ''].filter((v) => v !== '' && v !== null).join(' · ');
  const taken = new Set(pairs.flat());

  return (
    <>
      <button type="button" className="btn" onClick={show}>
        {m.bulk}
      </button>
      <Dialog
        open={open}
        size="lg"
        title={m.bulkTitle}
        closeLabel={common(locale).close}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn" data-autofocus onClick={() => setOpen(false)}>
              {results ? m.done : common(locale).cancel}
            </button>
            {!results && !none ? (
              <button type="button" className="btn btn-primary" disabled={action.busy || rows.length === 0 || rows.length > MAX_ROWS} onClick={send}>
                {fmt(m.bulkSend, { n: rows.length })}
              </button>
            ) : null}
          </>
        }
      >
        {loadError ? <ErrorNotice error={loadError} locale={locale} /> : null}
        {students === null && !loadError ? <p>{m.loading}</p> : null}
        {none ? <p className="notice notice-info">{m.bulkNone}</p> : null}
        {results ? (
          <div aria-live="polite">
            <p>{fmt(m.bulkResult, { ok: results.filter((r) => r.ok).length, bad: results.filter((r) => !r.ok).length })}</p>
            <ul>
              {results.map((r, i) => (
                <li key={i}>
                  <b>{name(r.memberId)}</b> · {r.ok ? m.bulkOk : describeError(r.code ?? 'INTERNAL_ERROR', locale).message}
                </li>
              ))}
            </ul>
          </div>
        ) : students && !none ? (
          <>
            <p className="help-text">{m.bulkNote}</p>
            <label className="field">
              <span>{m.bulkDivision}</span>
              <select
                value={divisionId}
                onChange={(e) => {
                  setDivisionId(e.target.value);
                  reset();
                }}
              >
                {divisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.takenCount}/{d.capacity})
                  </option>
                ))}
              </select>
            </label>
            {isPair ? (
              <>
                <div className="field-row">
                  {([0, 1] as const).map((i) => (
                    <label key={i} className="field">
                      <span>{i ? m.bulkSecond : m.bulkFirst}</span>
                      <select value={pair[i]} onChange={(e) => setPair((p) => (i ? [p[0], e.target.value] : [e.target.value, p[1]]))}>
                        <option value="">{m.choose}</option>
                        {students.items
                          .filter((s) => !taken.has(s.memberId) && s.memberId !== pair[i ? 0 : 1])
                          .map((s) => (
                            <option key={s.memberId} value={s.memberId}>
                              {label(s)}
                            </option>
                          ))}
                      </select>
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!pair[0] || !pair[1]}
                  onClick={() => {
                    setPairs((list) => [...list, pair]);
                    setPair(['', '']);
                  }}
                >
                  {m.bulkAddPair}
                </button>
                <ul>
                  {pairs.map((p, i) => (
                    <li key={p.join()}>
                      {name(p[0])} / {name(p[1])}{' '}
                      <button type="button" className="btn btn-sm" aria-label={fmt(m.bulkDropPair, { name: name(p[0]) })} onClick={() => setPairs((list) => list.filter((_, j) => j !== i))}>
                        {m.remove}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <fieldset className="division">
                <legend>{m.bulkStudents}</legend>
                {students.items.map((s) => (
                  <label key={s.memberId} className="check">
                    <input type="checkbox" checked={picked.includes(s.memberId)} onChange={(e) => setPicked((list) => (e.target.checked ? [...list, s.memberId] : list.filter((id) => id !== s.memberId)))} />
                    {label(s)}
                  </label>
                ))}
              </fieldset>
            )}
            {action.error ? <ErrorNotice error={action.error} locale={locale} /> : null}
          </>
        ) : null}
      </Dialog>
    </>
  );
}
