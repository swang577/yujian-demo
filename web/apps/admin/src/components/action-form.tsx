'use client';

import { pickText, type Locale } from '@aiyundong/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ALL_FORMS, type AnyFormId } from '@/lib/all-forms';
import type { FormDef, Option, Plan, Values } from '@/lib/forms';
import { clearRefundLock, readRefundLock, writeRefundLock, type RefundLock } from '@/lib/refund-lock';
import { ConfirmDialog } from './confirm-dialog';
import { RefundLockPanel } from './refund-lock-panel';

/** Money and create actions start from empty fields again, so a repeat has to be typed again. */
const RESET_ON_DONE = new Set<AnyFormId>([
  'refund', 'consent', 'gearBrand', 'gearCategory', 'gearSchemaDraft', 'gearProduct', 'assignRole',
  'shopLocationCreate', 'shopListingCreate', 'shopReceipt', 'shopAdjust', 'shopTransfer', 'venueCreate', 'venueStaff', 'venueCoach',
]);

/** Renders one entry of `ALL_FORMS`: validate, confirm, send, show what came back. */
export function ActionForm({ id, locale, context = {}, choices, onDone }: { id: AnyFormId; locale: Locale; context?: Values; choices?: Record<string, Option[]>; onDone?: () => void }) {
  const def: FormDef = ALL_FORMS[id];
  const fields = def.fields.filter((f) => !f.show || f.show(context));
  /** Lists read at request time (for example stock locations) replace a field's fixed options. */
  const optionsOf = (name: string, own?: Option[]) => (choices?.[name] ?? own)?.filter((o) => !o.show || o.show(context));
  const start = (): Values => ({
    ...def.initial(context),
    ...Object.fromEntries(Object.entries(choices ?? {}).map(([name, list]) => [name, context[name] ?? list[0]?.value ?? ''])),
  });
  const en = locale === 'en';
  const router = useRouter();
  const prefix = useId();
  const [values, setValues] = useState<Values>(start);
  const [plan, setPlan] = useState<Plan | null>(null);
  /**
   * One key per unfinished request (a stock receipt with an unknown outcome stays the same receipt after
   * the dialog is reopened). Refunds are left to the refund lock and take a key per dialog.
   */
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const [key, setKey] = useState<string | undefined>(undefined);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ title: string; data: unknown; tone?: 'ok' | 'warn' | 'err' } | null>(null);
  const money = id === 'refund';
  const [lock, setLock] = useState<RefundLock | null>(null);
  const syncLock = () => {
    if (money) setLock(readRefundLock());
  };
  // Read after mount: the server render has no storage.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- Read the browser refund lock after hydration and recheck before every submission.
  useEffect(syncLock, [money]);

  /** The backend's figure is what moved; anything but the requested amount keeps the lock and warns. */
  function finish(sent: Plan, data: unknown) {
    const pending = (id === 'shopReturnFinish' || id === 'shopReturnInspect') &&
      (data as { status?: string } | null)?.status === 'refunding';
    const report = pending
      ? { tone: 'warn' as const, title: en ? 'Refund pending. Check the refund ledger.' : '退款仍在处理中，请查看退款记录。' }
      : sent.report?.(data);
    let title = report?.title ?? sent.title;
    if (sent.refund) {
      const fen = (data as { amountFen?: unknown } | null)?.amountFen;
      const returnedFen = typeof fen === 'number' && Number.isInteger(fen) ? fen : null;
      if (returnedFen === sent.refund.amountFen) clearRefundLock();
      else {
        writeRefundLock({ ...sent.refund, returnedFen });
        // A mismatch gets no success notice: the lock panel carries the warning.
        title = '';
      }
      syncLock();
    }
    setDone(title ? { title, data, tone: report?.tone } : null);
    if (RESET_ON_DONE.has(id)) setValues(start());
    setPlan(null);
    attempt.current = null;
    onDone?.();
    router.refresh();
  }

  function reopen() {
    clearRefundLock();
    setLock(null);
    setDone(null);
    setError('');
    setValues(start());
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setDone(null);
    if (money && readRefundLock()) return syncLock();
    const built = def.build(values, locale, context);
    setError(built.ok ? '' : built.error);
    if (!built.ok) return;
    if (!money) {
      const signature = JSON.stringify(built.plan.request);
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      setKey(attempt.current.key);
    }
    setPlan(built.plan);
  }

  return (
    // method="post": a click before hydration must not put phone numbers into the URL.
    <form className="form" method="post" onSubmit={submit} noValidate data-form={id}>

      {fields.map((field) => {
        const inputId = `${prefix}-${field.name}`;
        const value = values[field.name] ?? '';
        const set = (next: string) => setValues((current) => ({ ...current, [field.name]: next }));
        const label = pickText(locale, field.label);
        if (field.kind === 'checkbox') {
          return (
            <label key={field.name} className="check">
              <input type="checkbox" name={field.name} checked={value === 'true'} onChange={(e) => set(String(e.target.checked))} />
              <span>{label}</span>
            </label>
          );
        }
        const common = { id: inputId, name: field.name, value, placeholder: field.placeholder };
        return (
          <div className="field" key={field.name}>
            <label htmlFor={inputId}>{label}</label>
            {field.kind === 'textarea' || field.kind === 'code' ? (
              <textarea {...common} className={field.kind === 'code' ? 'code' : undefined} rows={field.kind === 'code' ? 12 : 4} spellCheck={field.kind !== 'code'} onChange={(e) => set(e.target.value)} />
            ) : field.kind === 'select' || choices?.[field.name] ? (
              <select {...common} onChange={(e) => set(e.target.value)}>
                {optionsOf(field.name, field.options)?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {pickText(locale, option.label)}
                  </option>
                ))}
              </select>
            ) : (
              <input {...common} type={field.kind === 'datetime' ? 'datetime-local' : 'text'} autoComplete="off" onChange={(e) => set(e.target.value)} />
            )}
          </div>
        );
      })}
      <div aria-live="polite">
        {error ? (
          <div className="notice notice-err" role="alert">
            {error}
          </div>
        ) : null}
        {done ? (
          <div className={`notice notice-${done.tone ?? 'ok'}`} role="status">
            <b>
              {done.tone && done.tone !== 'ok' ? '' : en ? 'Done: ' : '已完成：'}
              {done.title}
            </b>
            {done.data && !id.startsWith('shop') ? <pre className="json">{JSON.stringify(done.data, null, 2)}</pre> : null}
          </div>
        ) : null}
      </div>
      {lock && !plan ? <RefundLockPanel lock={lock} locale={locale} onReopen={reopen} /> : null}
      <button type="submit" className="btn sm" disabled={lock !== null}>
        {pickText(locale, def.submit)}
      </button>
      {plan ? (
        <ConfirmDialog
          plan={plan}
          idempotencyKey={key}
          locale={locale}
          onClose={() => {
            setPlan(null);
            syncLock();
          }}
          onFail={(code) => {
            syncLock();
            // someone changed it first: load the latest, so the next attempt carries its version
            // an unclear outcome: show what the backend now holds
            if (code === 'VERSION_CONFLICT' || (!money && (code === 'UPSTREAM_UNAVAILABLE' || code === 'PAYMENT_PROVIDER_UNAVAILABLE'))) router.refresh();
          }}
          onDone={(data) => finish(plan, data)}
        />
      ) : null}
    </form>
  );
}
