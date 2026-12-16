'use client';

import { useId, useState } from 'react';
import { fmt, type Locale } from '@/lib/i18n';
import { weekdayName } from '@/lib/shanghai';
import { errorAt, validIntervalTimes } from '../lib/hours-validate';
import type { HoursError, HoursWarning } from '../lib/hours-validate';
import type { Interval } from '../lib/types';
import { st } from '../messages';

export function WeeklyHoursEditor({
  locale,
  week,
  onChange,
  errors,
  warnings,
  slotMinutes,
  readOnly,
}: {
  locale: Locale;
  week: Interval[][];
  onChange: (next: Interval[][]) => void;
  errors: HoursError[];
  warnings: HoursWarning[];
  slotMinutes: number;
  readOnly?: boolean;
}) {
  const t = st(locale);
  const uid = useId();
  const [copyFrom, setCopyFrom] = useState<number | null>(null);
  const [copyTargets, setCopyTargets] = useState<number[]>([]);

  const setDay = (d: number, list: Interval[]) => onChange(week.map((x, i) => (i === d ? list : x)));
  const update = (d: number, i: number, patch: Partial<Interval>) => setDay(d, week[d]!.map((iv, k) => (k === i ? { ...iv, ...patch } : iv)));

  return (
    <div className="week">
      {week.map((day, d) => {
        const name = weekdayName(d, locale);
        const dayErr = errorAt(errors, `week.${d}`);
        return (
          <fieldset key={d} className="weekday">
            <legend>{name}</legend>
            <div className="weekday-body">
              {day.length === 0 ? <span className="rest">{t.hoursRest}</span> : null}
              {day.map((iv, i) => {
                const path = `week.${d}.${i}`;
                const err = errorAt(errors, path);
                const warn = warnings.some((w) => w.path === path);
                const midnight = iv.end === '24:00';
                const msgId = `${uid}-${d}-${i}`;
                if (readOnly) {
                  return (
                    <span key={i} className="chip chip-ok num">{iv.start}–{iv.end}</span>
                  );
                }
                return (
                  <div key={i} className="interval">
                    <input
                      type="time"
                      step={1800}
                      className="timeinput"
                      aria-label={`${name} ${i + 1} ${t.hoursStart}`}
                      value={validIntervalTimes({ start: iv.start, end: '24:00' }) ? iv.start : ''}
                      aria-invalid={err ? true : undefined}
                      aria-describedby={err || warn ? msgId : undefined}
                      onChange={(e) => update(d, i, { start: e.target.value })}
                    />
                    <span aria-hidden>–</span>
                    <input
                      type="time"
                      step={1800}
                      className="timeinput"
                      aria-label={`${name} ${i + 1} ${t.hoursEnd}`}
                      value={midnight ? '' : iv.end}
                      disabled={midnight}
                      aria-invalid={err ? true : undefined}
                      aria-describedby={err || warn ? msgId : undefined}
                      onChange={(e) => update(d, i, { end: e.target.value })}
                    />
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={midnight}
                        onChange={(e) => update(d, i, { end: e.target.checked ? '24:00' : '22:00' })}
                      />
                      {t.hoursMidnight}
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`${name} ${i + 1} ${t.hoursRemove}`}
                      onClick={() => setDay(d, day.filter((_, k) => k !== i))}
                    >
                      {t.hoursRemove}
                    </button>
                    {err ? <small id={msgId} className="err" role="alert">{t.hoursErr[err]}</small> : warn ? <small id={msgId} className="help">{t.hoursTail}</small> : null}
                  </div>
                );
              })}
            </div>
            {dayErr ? <small className="err" role="alert">{t.hoursErr[dayErr]}</small> : null}
            {readOnly ? null : (
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setDay(d, [...day, day.length === 0 ? { start: '09:00', end: '18:00' } : { start: '18:00', end: '22:00' }])}
                >
                  {t.hoursAdd}
                </button>
                {day.length > 0 ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    aria-expanded={copyFrom === d}
                    onClick={() => {
                      setCopyFrom(copyFrom === d ? null : d);
                      setCopyTargets([]);
                    }}
                  >
                    {t.hoursCopyTo}
                  </button>
                ) : null}
              </div>
            )}
            {copyFrom === d ? (
              <div className="actions" role="group" aria-label={`${name} ${t.hoursCopyTo}`}>
                {week.map((_, k) =>
                  k === d ? null : (
                    <label key={k} className="check">
                      <input
                        type="checkbox"
                        checked={copyTargets.includes(k)}
                        onChange={(e) => setCopyTargets(e.target.checked ? [...copyTargets, k] : copyTargets.filter((x) => x !== k))}
                      />
                      {weekdayName(k, locale)}
                    </label>
                  ),
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={copyTargets.length === 0}
                  onClick={() => {
                    onChange(week.map((x, k) => (copyTargets.includes(k) ? day.map((iv) => ({ ...iv })) : x)));
                    setCopyFrom(null);
                  }}
                >
                  {t.hoursCopyApply}
                </button>
              </div>
            ) : null}
          </fieldset>
        );
      })}
      <p className="sub" style={{ margin: 0, color: 'var(--ink-soft)', fontSize: 13 }}>{fmt(t.hoursSub, { n: slotMinutes })}</p>
    </div>
  );
}
