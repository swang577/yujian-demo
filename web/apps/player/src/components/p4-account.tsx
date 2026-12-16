'use client';

import './svc.css';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { SMS_RESEND_SECONDS } from '@aiyundong/api-client/phone';
import { useI18n } from './i18n-provider';
import { Button, ConfirmDialog, FormError } from './ui';
import { phoneMatchesMask } from '@/lib/account';
import { apiRequest, routePost } from '@/lib/client-api';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { isMainlandMobile, isSmsCode } from '@/lib/phone';
import { formatDate } from '@/lib/time';
import { newKey } from '@/lib/uuid';

type DataRequest = { id: string; status: string; artifactUrl?: string | null };

const EXPORT_KEY = 'ayd_export_request';
const STATUSES = ['completed', 'pending', 'processing', 'failed'];

export function ExportPanel() {
  const { t } = useI18n();
  const [latest, setLatest] = useState<DataRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function read(id: string) {
    const r = await apiRequest<DataRequest>('GET', `consent/dsr/${encodeURIComponent(id)}`);
    if (r.ok) setLatest(r.data);
    else if (r.status === 404 || r.status === 403) window.sessionStorage.removeItem(EXPORT_KEY);
    else setError(r.error);
  }

  useEffect(() => {
    const id = window.sessionStorage.getItem(EXPORT_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read updates state only after the export request resolves.
    if (id) void read(id);
  }, []);

  async function create() {
    setBusy(true);
    setError(null);
    const r = await apiRequest<DataRequest>('POST', 'consent/dsr/export', {}, { idempotencyKey: newKey() });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    window.sessionStorage.setItem(EXPORT_KEY, r.data.id);
    setLatest(r.data);
  }

  const ready = latest?.status === 'completed' && latest.artifactUrl;
  return (
    <section className="sec" aria-labelledby="export-h">
      <h2 id="export-h">{t('p4.export.title')}</h2>
      <p className="soft">{t('p4.export.body')}</p>
      {latest ? (
        <p role="status">
          {t('p4.export.status', { status: t(`p4.export.status.${STATUSES.includes(latest.status) ? latest.status : 'processing'}` as DictKey) })}
        </p>
      ) : null}
      <FormError error={error} />
      <div className="svc-acts">
        <Button onClick={() => void create()} busy={busy}>{t('p4.export.go')}</Button>
        {ready ? (
          <a className="btn o" href={`/api/export/${latest.id}`} download>
            {t('p4.export.download')}
          </a>
        ) : latest ? (
          <button type="button" className="btn o" onClick={() => void read(latest.id)}>{t('p4.export.refresh')}</button>
        ) : null}
      </div>
    </section>
  );
}

export function DeletionPanel({ phoneMasked, scheduledAt: initial }: { phoneMasked: string; scheduledAt: string | null }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [scheduledAt, setScheduledAt] = useState(initial);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const complete = isMainlandMobile(phone);
  const mine = complete && phoneMatchesMask(phone, phoneMasked);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  async function send() {
    if (!mine || cooldown > 0 || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const r = await routePost('/api/auth/request-code', { phone });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      if (r.retryAfter) setCooldown(r.retryAfter);
      return;
    }
    setSent(true);
    setCooldown(SMS_RESEND_SECONDS);
  }

  function ask(e: FormEvent) {
    e.preventDefault();
    if (mine && isSmsCode(code)) setConfirming(true);
  }

  async function request() {
    setBusy(true);
    setError(null);
    const r = await apiRequest<{ deletionScheduledAt: string }>('POST', 'auth/account/deletion/request', { code }, { idempotencyKey: newKey() });
    if (r.ok) {
      // The data-request record is bookkeeping; the scheduled date above is what deletes the account.
      await apiRequest('POST', 'consent/dsr/deletion', {}, { idempotencyKey: newKey() });
    }
    setBusy(false);
    setConfirming(false);
    setCode('');
    if (!r.ok) return setError(r.error);
    setScheduledAt(r.data.deletionScheduledAt);
    setSent(false);
    router.refresh();
  }

  async function cancel() {
    setBusy(true);
    setError(null);
    const r = await apiRequest('POST', 'auth/account/deletion/cancel', {}, { idempotencyKey: newKey() });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setScheduledAt(null);
    setNotice(t('p4.del.cancelled'));
    router.refresh();
  }

  return (
    <section className="sec" id="delete" aria-labelledby="del-h">
      <h2 id="del-h">{t('p4.del.title')}</h2>
      {notice ? <p role="status">{notice}</p> : null}
      {scheduledAt ? (
        <>
          <p className="tip" role="status">{t('p4.del.scheduled', { date: formatDate(scheduledAt, locale) })}</p>
          <FormError error={error} />
          <Button onClick={() => void cancel()} busy={busy}>{t('p4.del.cancel')}</Button>
        </>
      ) : (
        <form className="svc-form" onSubmit={ask}>
          <p className="soft">{t('p4.del.body')}</p>
          <label>
            {t('p4.del.phone')}
            <input inputMode="numeric" autoComplete="tel-national" maxLength={11} value={phone} onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '')); setSent(false); setError(null); }} />
          </label>
          {complete && !mine ? <p className="meta" role="alert">{t('p4.del.mismatch')}</p> : null}
          <button type="button" className="btn o sm" disabled={!mine || cooldown > 0 || busy} onClick={() => void send()}>
            {cooldown > 0 ? t('p4.del.resend', { n: cooldown }) : t('p4.del.send')}
          </button>
          {sent ? <p className="meta" role="status">{t('p4.del.sent')}</p> : null}
          <label>
            {t('p4.del.code')}
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setError(null); }} />
          </label>
          <FormError error={error} />
          <Button type="submit" variant="ghost" disabled={!mine || !isSmsCode(code) || busy}>{t('p4.del.go')}</Button>
        </form>
      )}
      <ConfirmDialog
        open={confirming}
        title={t('p4.del.confirmTitle')}
        consequence={t('p4.del.confirmBody')}
        confirmLabel={t('p4.del.go')}
        danger
        busy={busy}
        onConfirm={() => void request()}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}
