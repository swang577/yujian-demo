'use client';

import { useId, useRef, useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { KeyHolder } from '@/lib/idempotency';
import { fmt, type Locale } from '@/lib/i18n';
import { addDays, formatDateLabel } from '@/lib/shanghai';
import { useCooldown } from '@/lib/use-cooldown';
import { checkBlock } from '../lib/block';
import { schedulingApi } from '../lib/api';
import type { ScheduleSlot } from '../lib/types';
import { st } from '../messages';

type Done = { date: string; start: string; end: string; reason: string };

/** Block a time range. Allowed for owner, manager and front desk; the backend decides. */
export function BlockForm({
  locale,
  resourceId,
  today,
  slots,
  onDone,
  api = schedulingApi,
}: {
  locale: Locale;
  resourceId: string;
  today: string;
  slots: ScheduleSlot[];
  onDone: () => void;
  api?: Pick<typeof schedulingApi, 'block'>;
}) {
  const t = st(locale);
  const uid = useId();
  const [date, setDate] = useState(addDays(today, 1));
  const [start, setStart] = useState('11:00');
  const [end, setEnd] = useState('13:00');
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState(false);
  // the range just blocked: once the schedule refreshes it overlaps itself, which is not a warning
  const [sent, setSent] = useState('');
  const [done, setDone] = useState<Done[]>([]);
  const keys = useRef(new KeyHolder());
  const cooldown = useCooldown();

  const check = checkBlock({ date, start, end, reason }, today, slots);
  const fieldErr = (f: string) => {
    const e = check.errors.find((x) => x.field === f);
    return e && touched ? t.blockErr[e.code as keyof typeof t.blockErr] : undefined;
  };
  const preview = checkBlock({ date, start, end, reason: 'x' }, today, slots);
  const rangeErr = preview.errors.find((x) => x.field === 'range');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setOk(false);
    if (!check.ok || !check.range) return;
    setBusy(true);
    setError(null);
    try {
      const key = keys.current.keyFor(JSON.stringify({ resourceId, ...check.range, reason: reason.trim() }));
      await api.block(resourceId, { ...check.range, reason: reason.trim() }, key);
      keys.current.reset();
      setOk(true);
      setSent(`${date} ${start} ${end}`);
      setDone((d) => [{ date, start, end, reason: reason.trim() }, ...d]);
      setReason('');
      setTouched(false);
      onDone();
    } catch (err) {
      setError(err);
      if (err instanceof ApiError && err.code === 'RATE_LIMITED') cooldown.trigger();
      if (err instanceof ApiError && err.code === 'SLOT_UNAVAILABLE') onDone(); // the schedule is stale: refresh
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-labelledby={`${uid}-h`}>
      <h2 id={`${uid}-h`} style={{ margin: '0 0 4px' }}>{t.blockTitle}</h2>
      <p className="sub" style={{ margin: '0 0 12px', color: 'var(--ink-soft)', fontSize: 13.5 }}>{t.blockSub}</p>
      <div className="field-row">
        <label className="field">
          <span>{t.blockDate}</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={fieldErr('date') ? true : undefined} />
          {fieldErr('date') ? <small className="err">{fieldErr('date')}</small> : null}
        </label>
        <label className="field">
          <span>{t.blockStart}</span>
          <input type="time" step={1800} value={start} onChange={(e) => setStart(e.target.value)} aria-invalid={fieldErr('start') ? true : undefined} />
          {fieldErr('start') ? <small className="err">{fieldErr('start')}</small> : null}
        </label>
        <label className="field">
          <span>{t.blockEnd}</span>
          <input type="time" step={1800} value={end} onChange={(e) => setEnd(e.target.value)} aria-invalid={fieldErr('end') ? true : undefined} />
          {fieldErr('end') ? <small className="err">{fieldErr('end')}</small> : null}
        </label>
      </div>
      <label className="field">
        <span>{t.blockReason}</span>
        <input
          maxLength={220}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-invalid={fieldErr('reason') ? true : undefined}
          aria-describedby={fieldErr('reason') ? `${uid}-r` : undefined}
        />
        {fieldErr('reason') ? <small id={`${uid}-r`} className="err" role="alert">{fieldErr('reason')}</small> : null}
      </label>
      {preview.range ? (
        <p className="help" style={{ margin: '0 0 8px' }}>
          {fmt(t.blockPreview, { date: formatDateLabel(date, locale), start, end, hours: preview.hours })}
        </p>
      ) : null}
      {preview.warnings.includes('outside_horizon') ? <div className="notice notice-warn">{t.blockOutside}</div> : null}
      {rangeErr && sent !== `${date} ${start} ${end}` ? (
        <div className="notice notice-err" role="alert">
          {rangeErr.code === 'overlap_blocked' ? t.blockOverlapBlocked : t.blockConflict}
        </div>
      ) : null}
      {error ? (
        error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE' ? (
          <div className="notice notice-err" role="alert">{t.blockConflict}</div>
        ) : (
          <ErrorNotice error={error} locale={locale} />
        )
      ) : null}
      <div aria-live="polite">{ok ? <div className="notice notice-ok">{t.blockDone}</div> : null}</div>
      <div className="actions" style={{ marginTop: 10 }}>
        <button type="submit" className="btn btn-primary" disabled={busy || cooldown.locked || !!rangeErr}>
          {busy ? t.saving : t.blockSubmit}
        </button>
      </div>
      {done.length > 0 ? (
        <div style={{ marginTop: 14 }}>
          <h3 style={{ fontSize: 14, margin: '0 0 6px' }}>{t.blockSession}</h3>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14 }}>
            {done.map((d, i) => (
              <li key={i}>
                <span className="num">{formatDateLabel(d.date, locale)} {d.start}-{d.end}</span> · {d.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}
