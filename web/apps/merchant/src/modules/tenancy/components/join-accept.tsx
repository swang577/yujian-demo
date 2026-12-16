'use client';

import { useRef, useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { KeyHolder } from '@/lib/idempotency';
import type { Locale } from '@/lib/i18n';
import { tenancyApi } from '../lib/api';
import { tt } from '../messages';

/** Accept button for /join/<id> and the paste box on the no-venue screen. */
export function JoinAccept({
  locale,
  invitationId,
  onDone = () => window.location.assign('/'),
  api = tenancyApi,
}: {
  locale: Locale;
  invitationId: string;
  onDone?: () => void;
  api?: Pick<typeof tenancyApi, 'accept'>;
}) {
  const t = tt(locale);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [joined, setJoined] = useState(false);
  const key = useRef(new KeyHolder());

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await api.accept(invitationId, key.current.keyFor(invitationId));
      setJoined(true);
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      {error ? <ErrorNotice error={error} locale={locale} /> : null}
      <div aria-live="polite">{joined ? <div className="notice notice-ok">{t.joinDone}</div> : null}</div>
      <div className="actions" style={{ marginTop: 14 }}>
        <button type="button" className="btn btn-primary" onClick={accept} disabled={busy || joined}>
          {busy ? t.joinAccepting : t.joinAccept}
        </button>
      </div>
    </div>
  );
}
