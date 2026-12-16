'use client';

import type { Locale } from '@aiyundong/ui';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '@/lib/auth-client';
import { describeAdminError } from '@/lib/console-errors';
import { isSessionEnded, type Described } from '@/lib/error-messages';
import { goToLogin } from './confirm-dialog';

/** Identity documents open only through an audited, short-lived signed URL. */
export function LicenseViewer({ assetId, locale }: { assetId: string; locale: Locale }) {
  const en = locale === 'en';
  const [reason, setReason] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState<Described | null>(null);
  // Every request is audited and counts against the daily reveal limit, so only one at a time.
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  async function open(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    setUrl('');
    if (reason.trim().length < 10) {
      setError({ message: en ? 'Give a reason of at least 10 characters.' : '请填写至少 10 个字的查看事由。', hint: '' });
      return;
    }
    setError(null);
    pending.current = true;
    setBusy(true);
    const result = await callApi<{ url?: unknown }>(
      { method: 'POST', path: `/api/bff/admin/media/assets/${encodeURIComponent(assetId)}/read-url`, body: { justification: reason.trim() } },
      crypto.randomUUID(),
    );
    pending.current = false;
    setBusy(false);
    if (!result.ok) {
      if (isSessionEnded(result.code)) return goToLogin(result.code);
      return setError(describeAdminError(result.code, locale));
    }
    const link = result.data?.url;
    if (typeof link === 'string' && /^https?:\/\//.test(link)) setUrl(link);
    else setError(describeAdminError('UPSTREAM_UNAVAILABLE', locale));
  }

  return (
    <form className="form" onSubmit={open} noValidate>
      <div className="field">
        <label htmlFor="license-reason">{en ? 'Business licence: why do you need it? (recorded in the audit log)' : '营业执照：查看事由（写入审计记录）'}</label>
        <input id="license-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div aria-live="polite">
        {error ? (
          <div className="notice notice-err" role="alert">
            <b>{error.message}</b>
            {error.hint}
          </div>
        ) : null}
        {url ? (
          <p className="notice notice-ok">
            <a href={url} target="_blank" rel="noopener noreferrer">
              {en ? 'Open the licence (link expires shortly)' : '打开营业执照（链接短时有效）'}
            </a>
          </p>
        ) : null}
      </div>
      <button type="submit" className="btn o sm" disabled={busy}>
        {en ? 'Request access' : '申请查看'}
      </button>
    </form>
  );
}
