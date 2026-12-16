'use client';

import { useMemo, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { KeyHolder } from '@/lib/idempotency';
import { common, type Locale } from '@/lib/i18n';
import { useCooldown } from '@/lib/use-cooldown';
import { schedulingApi } from '../lib/api';
import { SLOT_MINUTES, type Resource } from '../lib/types';
import { st } from '../messages';

export function suggestName(existing: string[], locale: Locale): string {
  const used = new Set(existing.map((n) => n.trim().toLowerCase()));
  for (let n = existing.length + 1; n < existing.length + 200; n++) {
    const name = locale === 'en' ? `Court ${n}` : `${n} 号场`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return '';
}

export function isDuplicateName(name: string, existing: string[]): boolean {
  const n = name.trim().toLowerCase();
  return existing.some((e) => e.trim().toLowerCase() === n);
}

export function CourtCreateDialog({
  open,
  locale,
  locationId,
  courts,
  onClose,
  onCreated,
  api = schedulingApi,
}: {
  open: boolean;
  locale: Locale;
  locationId: string;
  courts: Array<{ name: string; displayIndex: number }>;
  onClose: () => void;
  onCreated: (court: Resource) => void;
  api?: Pick<typeof schedulingApi, 'createCourt'>;
}) {
  const t = st(locale);
  const c = common(locale);
  const names = useMemo(() => courts.map((x) => x.name), [courts]);
  const nextIndex = courts.reduce((m, x) => Math.max(m, x.displayIndex), 0) + 1;
  const [name, setName] = useState(() => suggestName(names, locale));
  const [slot, setSlot] = useState(60);
  const [order, setOrder] = useState(String(nextIndex));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const keys = useRef(new KeyHolder());
  const cooldown = useCooldown();

  const trimmed = name.trim();
  const orderNum = /^\d+$/.test(order) ? Number(order) : NaN;
  const nameErr = trimmed.length < 1 || trimmed.length > 80 ? t.courtNameLen : isDuplicateName(trimmed, names) ? t.courtDup : null;
  const orderErr = !(orderNum >= 0 && orderNum <= 10000) ? t.courtOrderBad : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (nameErr || orderErr) return;
    setBusy(true);
    setError(null);
    try {
      const body = { locationId, name: trimmed, slotMinutes: slot, displayIndex: orderNum };
      const created = await api.createCourt(body, keys.current.keyFor(JSON.stringify(body)));
      keys.current.reset();
      onCreated(created);
    } catch (err) {
      setError(err);
      if (err instanceof ApiError && err.code === 'RATE_LIMITED') cooldown.trigger();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={t.courtCreate} closeLabel={c.close} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <label className="field">
          <span>{t.courtName}</span>
          <input
            data-autofocus
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={touched && nameErr ? true : undefined}
            aria-describedby="cc-name-err"
          />
          {nameErr && (touched || isDuplicateName(trimmed, names)) ? <small id="cc-name-err" className="err" role="alert">{nameErr}</small> : null}
        </label>
        <label className="field">
          <span>{t.courtSlot}</span>
          <select value={slot} onChange={(e) => setSlot(Number(e.target.value))}>
            {SLOT_MINUTES.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <small className="help">{t.courtSlotHelp}</small>
        </label>
        <label className="field">
          <span>{t.courtOrder}</span>
          <input inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value)} aria-invalid={touched && orderErr ? true : undefined} />
          {touched && orderErr ? <small className="err" role="alert">{orderErr}</small> : <small className="help">{t.courtOrderHelp}</small>}
        </label>
        {error ? <ErrorNotice error={error} locale={locale} /> : null}
        <div className="modal-foot" style={{ padding: '14px 0 14px' }}>
          <button type="button" className="btn" onClick={onClose}>{c.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={busy || cooldown.locked || (touched && !!(nameErr || orderErr))}>
            {busy ? t.saving : t.courtCreateSubmit}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
