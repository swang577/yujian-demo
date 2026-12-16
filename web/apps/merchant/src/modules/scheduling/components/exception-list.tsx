'use client';

import { useId, useState } from 'react';
import { type Locale } from '@/lib/i18n';
import { addDays, formatDateLabel } from '@/lib/shanghai';
import { errorAt, type HoursError } from '../lib/hours-validate';
import { MAX_EXCEPTIONS, type ExceptionRow } from '../lib/types';
import { st } from '../messages';

export function ExceptionList({
  locale,
  rows,
  onChange,
  errors,
  today,
  readOnly,
}: {
  locale: Locale;
  rows: ExceptionRow[];
  onChange: (next: ExceptionRow[]) => void;
  errors: HoursError[];
  today: string;
  readOnly?: boolean;
}) {
  const t = st(locale);
  const uid = useId();
  const [date, setDate] = useState('');
  const [closed, setClosed] = useState(true);
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('12:00');
  const [reason, setReason] = useState('');
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => a.r.date.localeCompare(b.r.date));
  const canAdd = date !== '' && rows.length < MAX_EXCEPTIONS && !rows.some((x) => x.date === date);

  return (
    <div>
      {rows.length === 0 ? <p className="rest">{t.excNone}</p> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {sorted.map(({ r, i }) => {
          const err = errorAt(errors, `exc.${i}`);
          return (
            <li key={r.date + i} className="actions" style={{ padding: '6px 0', borderBottom: '1px dashed var(--line)' }}>
              <b className="num" style={{ minWidth: 118 }}>{formatDateLabel(r.date, locale)}</b>
              {r.closed ? <span className="chip chip-mute">{t.excClosed}</span> : <span className="chip chip-warn num">{r.start}–{r.end}</span>}
              {r.reason ? <span style={{ color: 'var(--ink-soft)' }}>{r.reason}</span> : null}
              {err ? <small className="err" role="alert">{t.hoursErr[err]}</small> : null}
              {readOnly ? null : (
                <button type="button" className="btn btn-sm" aria-label={`${formatDateLabel(r.date, locale)} ${t.excRemove}`} onClick={() => onChange(rows.filter((_, k) => k !== i))}>
                  {t.excRemove}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {readOnly ? null : (
        <div style={{ marginTop: 14 }}>
          <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>{t.excAdd}</h3>
          <div className="field-row">
            <label className="field">
              <span>{t.excDate}</span>
              <input type="date" min={today} max={addDays(today, 60)} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              <span>{t.excMode}</span>
              <select value={closed ? 'closed' : 'open'} onChange={(e) => setClosed(e.target.value === 'closed')}>
                <option value="closed">{t.excClosed}</option>
                <option value="open">{t.excSpecial}</option>
              </select>
            </label>
            {closed ? null : (
              <>
                <label className="field">
                  <span>{t.hoursStart}</span>
                  <input type="time" step={1800} value={start} onChange={(e) => setStart(e.target.value)} />
                </label>
                <label className="field">
                  <span>{t.hoursEnd}</span>
                  <input type="time" step={1800} value={end} onChange={(e) => setEnd(e.target.value)} />
                </label>
              </>
            )}
          </div>
          <label className="field" htmlFor={`${uid}-reason`}>
            <span>{t.excReason}</span>
            <input id={`${uid}-reason`} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {rows.length >= MAX_EXCEPTIONS ? <small className="err">{t.excMax}</small> : null}
          <button
            type="button"
            className="btn"
            disabled={!canAdd || (!closed && (!start || !end || start >= end))}
            onClick={() => {
              onChange([...rows, { date, closed, start: closed ? '' : start, end: closed ? '' : end, reason: reason.trim() }]);
              setDate('');
              setReason('');
            }}
          >
            {t.excAdd}
          </button>
        </div>
      )}
    </div>
  );
}
