'use client';

import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { describeError } from '@/lib/errors';
import { KeyHolder } from '@/lib/idempotency';
import { common, fmt, type Locale } from '@/lib/i18n';
import { addDays, weekdayName } from '@/lib/shanghai';
import { schedulingApi } from '../lib/api';
import { toAvailabilityBody } from '../lib/hours-validate';
import { inferWeeklyHours, type Inferred } from '../lib/infer-hours';
import { HORIZON_DAYS } from '../lib/types';
import { st } from '../messages';

type Court = { id: string; name: string; hasSlots: boolean };
type Row = { state: 'waiting' | 'saving' | 'saved' | 'failed'; error?: ApiError | unknown };

export function CopyHoursDialog({
  open,
  locale,
  courts,
  today,
  onClose,
  onFinished,
  api = schedulingApi,
}: {
  open: boolean;
  locale: Locale;
  courts: Court[];
  today: string;
  onClose: () => void;
  onFinished: () => void;
  api?: Pick<typeof schedulingApi, 'schedule' | 'saveAvailability'>;
}) {
  const t = st(locale);
  const c = common(locale);
  const [sourceId, setSourceId] = useState(() => (courts.find((x) => x.hasSlots) ?? courts[0])?.id ?? '');
  const [targets, setTargets] = useState<string[]>(() => courts.filter((x) => x.id !== sourceId).map((x) => x.id));
  const [withExc, setWithExc] = useState(true);
  const [src, setSrc] = useState<{ status: 'loading' | 'ready' | 'error'; data?: Inferred; error?: unknown }>({ status: 'loading' });
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [running, setRunning] = useState(false);
  const keys = useRef(new Map<string, KeyHolder>());
  const started = Object.keys(rows).length > 0;

  useEffect(() => {
    if (!open || !sourceId) return;
    let alive = true;
    setSrc({ status: 'loading' });
    api
      .schedule(sourceId, today, addDays(today, HORIZON_DAYS - 1))
      .then((s) => alive && setSrc({ status: 'ready', data: inferWeeklyHours(s.resource.slots, today) }))
      .catch((error) => alive && setSrc({ status: 'error', error }));
    return () => {
      alive = false;
    };
  }, [open, sourceId, today, api]);

  const body = src.data ? toAvailabilityBody({ week: src.data.week, exceptions: src.data.exceptions }, today, withExc) : null;
  const sourceHasHours = !!src.data?.week.some((d) => d.length > 0);

  async function run(ids: string[]) {
    if (!body) return;
    setRunning(true);
    const sig = JSON.stringify(body);
    for (const id of ids) {
      setRows((r) => ({ ...r, [id]: { state: 'saving' } }));
      const holder = keys.current.get(id) ?? new KeyHolder();
      keys.current.set(id, holder);
      try {
        await api.saveAvailability(id, body, holder.keyFor(sig));
        holder.reset();
        setRows((r) => ({ ...r, [id]: { state: 'saved' } }));
      } catch (error) {
        setRows((r) => ({ ...r, [id]: { state: 'failed', error } }));
      }
    }
    setRunning(false);
    onFinished();
  }

  function start() {
    setRows(Object.fromEntries(targets.map((id) => [id, { state: 'waiting' } as Row])));
    void run(targets);
  }
  const failed = Object.entries(rows).filter(([, r]) => r.state === 'failed').map(([id]) => id);
  const ok = Object.values(rows).filter((r) => r.state === 'saved').length;
  const finished = started && !running;
  const label = (s: Row['state']) => ({ waiting: t.copyWaiting, saving: t.copySaving, saved: t.copySaved, failed: t.copyFailed })[s];
  const nameOf = (id: string) => courts.find((x) => x.id === id)?.name ?? id;

  return (
    <Dialog
      open={open}
      size="lg"
      title={t.copyTitle}
      closeLabel={c.close}
      onClose={() => !running && onClose()}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={running}>{finished ? c.close : c.cancel}</button>
          {finished && failed.length > 0 ? (
            <button type="button" className="btn btn-primary" onClick={() => void run(failed)}>{t.copyRetry}</button>
          ) : null}
          {!started ? (
            <button type="button" className="btn btn-danger" disabled={!body || !sourceHasHours || targets.length === 0 || running} onClick={start}>
              {fmt(t.copyConfirm, { n: targets.length })}
            </button>
          ) : null}
        </>
      }
    >
      <div className="notice notice-warn">{t.copyWarn}</div>
      {!started ? (
        <>
          <label className="field" style={{ marginTop: 12 }}>
            <span>{t.copySource}</span>
            <select
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                setTargets(courts.filter((x) => x.id !== e.target.value).map((x) => x.id));
              }}
            >
              {courts.map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
            </select>
          </label>
          {src.status === 'loading' ? <p aria-busy="true">{t.copyLoading}</p> : null}
          {src.status === 'error' ? <ErrorNotice error={src.error} locale={locale} /> : null}
          {src.data ? (
            <>
              <div className="notice notice-info">{t.copyInferred}</div>
              {!sourceHasHours ? <div className="notice notice-err" role="alert">{t.copyEmptySource}</div> : null}
              {src.data.unresolved.length > 0 ? <div className="notice notice-warn">{fmt(t.copyUnresolved, { n: src.data.unresolved.length })}</div> : null}
              <table className="est" style={{ margin: '10px 0' }}>
                <tbody>
                  {src.data.week.map((d, i) => (
                    <tr key={i}>
                      <th scope="row" style={{ fontWeight: 600 }}>{weekdayName(i, locale)}</th>
                      <td className="num" style={{ textAlign: 'left' }}>{d.length === 0 ? t.hoursRest : d.map((iv) => `${iv.start}–${iv.end}`).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
          <fieldset style={{ border: 0, padding: 0, margin: '8px 0' }}>
            <legend style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 4 }}>{t.copyTargets}</legend>
            {courts.filter((x) => x.id !== sourceId).map((x) => (
              <label key={x.id} className="check">
                <input
                  type="checkbox"
                  checked={targets.includes(x.id)}
                  onChange={(e) => setTargets(e.target.checked ? [...targets, x.id] : targets.filter((id) => id !== x.id))}
                />
                {x.name}
              </label>
            ))}
            {targets.length === 0 ? <small className="err">{t.copyNoTargets}</small> : null}
          </fieldset>
          <label className="check">
            <input type="checkbox" checked={withExc} onChange={(e) => setWithExc(e.target.checked)} />
            {t.copyExceptions}
          </label>
        </>
      ) : (
        <div aria-live="polite" style={{ marginTop: 12 }}>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {Object.entries(rows).map(([id, r]) => (
              <li key={id} className="actions" style={{ padding: '6px 0', borderBottom: '1px dashed var(--line)' }}>
                <b style={{ minWidth: 120 }}>{nameOf(id)}</b>
                <span className={`chip ${r.state === 'saved' ? 'chip-ok' : r.state === 'failed' ? 'chip-danger' : 'chip-mute'}`}>{label(r.state)}</span>
                {r.state === 'failed' ? (
                  <span className="err" style={{ color: '#8a2a1f', fontSize: 13 }}>
                    {describeError(r.error instanceof ApiError ? r.error.code : 'INTERNAL_ERROR', locale).message}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {finished ? <p className="notice notice-info">{fmt(t.copyDone, { ok, bad: failed.length })}</p> : null}
        </div>
      )}
    </Dialog>
  );
}
