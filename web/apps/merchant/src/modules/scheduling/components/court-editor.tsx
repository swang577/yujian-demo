'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice, isForbidden } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { KeyHolder } from '@/lib/idempotency';
import { common, fmt, type Locale } from '@/lib/i18n';
import { useCooldown } from '@/lib/use-cooldown';
import { schedulingApi } from '../lib/api';
import { toAvailabilityBody, validateHours } from '../lib/hours-validate';
import type { Inferred } from '../lib/infer-hours';
import type { ExceptionRow, HoursState, Interval, ScheduleSlot } from '../lib/types';
import { st } from '../messages';
import { BlockForm } from './block-form';
import { ExceptionList } from './exception-list';
import { ScheduleList } from './schedule-list';
import { WeeklyHoursEditor } from './weekly-hours-editor';

const PRESET: Interval[][] = Array.from({ length: 7 }, () => [{ start: '09:00', end: '22:00' }]);

export function CourtEditor({
  locale,
  resource,
  today,
  slots,
  initial,
  canEditHours,
  canBlock,
  api = schedulingApi,
}: {
  locale: Locale;
  resource: { id: string; name: string; slotMinutes: number; status: string };
  today: string;
  slots: ScheduleSlot[];
  initial: Inferred;
  canEditHours: boolean;
  canBlock: boolean;
  api?: Pick<typeof schedulingApi, 'saveAvailability' | 'block'>;
}) {
  const t = st(locale);
  const c = common(locale);
  const router = useRouter();
  const [state, setState] = useState<HoursState>({ week: initial.week, exceptions: initial.exceptions });
  const [baseline, setBaseline] = useState(JSON.stringify({ week: initial.week, exceptions: initial.exceptions }));
  const [inferred, setInferred] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const keys = useRef(new KeyHolder());
  const cooldown = useCooldown();

  const validation = useMemo(() => validateHours(state, today, resource.slotMinutes), [state, today, resource.slotMinutes]);
  const dirty = JSON.stringify(state) !== baseline;
  const hasAnyHours = state.week.some((d) => d.length > 0);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  // Keep the 15 day schedule fresh while the page is open (server data re-read, editor state kept).
  useEffect(() => {
    const tick = () => router.refresh();
    const id = setInterval(tick, 30_000);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', tick);
    };
  }, [router]);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const body = toAvailabilityBody(state, today);
      await api.saveAvailability(resource.id, body, keys.current.keyFor(JSON.stringify(body)));
      keys.current.reset();
      setBaseline(JSON.stringify(state));
      setInferred(false);
      setSaved(true);
      setConfirm(false);
      router.refresh();
    } catch (e) {
      setError(e);
      setConfirm(false);
      if (e instanceof ApiError && e.code === 'RATE_LIMITED') cooldown.trigger();
    } finally {
      setBusy(false);
    }
  }

  const setWeek = (week: Interval[][]) => {
    setState((s) => ({ ...s, week }));
    setSaved(false);
  };
  const setExceptions = (exceptions: ExceptionRow[]) => {
    setState((s) => ({ ...s, exceptions }));
    setSaved(false);
  };

  return (
    <>
      {!hasAnyHours && !dirty ? <div className="notice notice-warn" role="status">{t.noHoursNotice}</div> : null}

      <section className="panel" aria-labelledby="hours-h">
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <h2 id="hours-h">{t.hoursTitle}</h2>
          {!canEditHours ? <span className="chip chip-mute">{c.readonly}</span> : null}
        </div>
        {inferred && initial.hasSlots ? <div className="notice notice-info" role="status">{t.hoursInferred}</div> : null}
        {initial.unresolved.length > 0 ? (
          <div className="notice notice-warn">
            {fmt(t.hoursUnresolved, { list: initial.unresolved.map((u) => u.date).join(', ') })}
          </div>
        ) : null}
        {!hasAnyHours && canEditHours ? (
          <div style={{ margin: '12px 0' }}>
            <p style={{ margin: '0 0 8px', fontWeight: 600 }}>{t.hoursNone}</p>
            <button type="button" className="btn" onClick={() => setWeek(PRESET.map((d) => d.map((i) => ({ ...i }))))}>
              {t.hoursPreset}
            </button>
          </div>
        ) : null}
        <div style={{ marginTop: 12 }}>
          <WeeklyHoursEditor
            locale={locale}
            week={state.week}
            onChange={setWeek}
            errors={validation.errors}
            warnings={validation.warnings}
            slotMinutes={resource.slotMinutes}
            readOnly={!canEditHours}
          />
        </div>
      </section>

      <section className="panel" aria-labelledby="exc-h">
        <h2 id="exc-h">{t.excTitle}</h2>
        <p className="sub">{t.excSub}</p>
        <ExceptionList locale={locale} rows={state.exceptions} onChange={setExceptions} errors={validation.errors} today={today} readOnly={!canEditHours} />
      </section>

      {canEditHours ? (
        <div className="savebar" role="region" aria-label={t.saveHours}>
          <div className="grow" aria-live="polite">
            {!validation.ok ? t.hoursBlockSave : saved ? t.saved : dirty ? t.unsaved : ''}
          </div>
          <button type="button" className="btn btn-primary" disabled={!validation.ok || busy || cooldown.locked || (!dirty && !inferred) } onClick={() => setConfirm(true)}>
            {busy ? t.saving : t.saveHours}
          </button>
        </div>
      ) : null}
      {error ? (isForbidden(error) ? <div className="notice notice-err" role="alert">{c.noAccess}</div> : <ErrorNotice error={error} locale={locale} />) : null}
      {saved ? <div className="notice notice-ok" role="status">{t.saved}</div> : null}

      {canBlock ? (
        <section className="panel" style={{ marginTop: 18 }}>
          <BlockForm locale={locale} resourceId={resource.id} today={today} slots={slots} onDone={() => router.refresh()} api={api} />
        </section>
      ) : null}

      <section className="panel" aria-labelledby="sched-h">
        <h2 id="sched-h">{t.schedTitle}</h2>
        <p className="sub">{t.schedSub}</p>
        <ScheduleList locale={locale} today={today} slots={slots} />
      </section>

      <Dialog
        open={confirm}
        title={t.hoursConfirmTitle}
        closeLabel={c.close}
        onClose={() => setConfirm(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirm(false)}>{c.cancel}</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={save} data-autofocus>{busy ? t.saving : t.saveHours}</button>
          </>
        }
      >
        <p>{t.hoursConfirm}</p>
      </Dialog>
      <Link href="/scheduling" hidden aria-hidden tabIndex={-1}>{t.back}</Link>
    </>
  );
}
