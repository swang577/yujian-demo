'use client';

import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ConfirmDialog, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import type { Translate } from '@/lib/i18n';
import { yuan } from '../lib/logic';
import { isCancellationQuote, type CancellationQuote, type Value } from '../lib/terms';

const amount = (t: Translate, v: Value) => (v.sessions > 0 ? t('bx.sessions', { n: v.sessions }) : yuan(v.fen));

/** What the confirm step says: the money (or sessions) that comes back, or is lost. */
export function consequenceText(t: Translate, q: CancellationQuote): string {
  if (q.requiresAcknowledgement) return t('bx.cancel.forfeit', { value: amount(t, q.forfeit) });
  if (q.refund.fen === 0 && q.refund.sessions === 0) return t('bx.cancel.nothing');
  return t(`bx.cancel.refund.${q.destination ?? 'original_payment'}`, { value: amount(t, q.refund) });
}

/** Asks the server what cancelling costs now, then cancels with an explicit acknowledgement if money is lost. */
export function CancelBooking<T>({ base, label, guard, onCancelled }: { base: string; label: string; guard: (v: unknown) => v is T; onCancelled: (booking: T) => void }) {
  const { t } = useI18n();
  const [quote, setQuote] = useState<CancellationQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function ask() {
    setBusy(true);
    setError(null);
    const res = await apiRequest('GET', `${base}/cancellation-quote`, undefined, { guard: isCancellationQuote });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    if (!res.data.cancellable) return setError({ code: res.data.blockedCode ?? 'CANCEL_NOT_REFUNDABLE' });
    setQuote(res.data);
  }

  async function cancel() {
    if (!quote) return;
    setBusy(true);
    const res = await apiRequest('POST', `${base}/cancel`, quote.requiresAcknowledgement ? { acknowledgeForfeit: true } : {}, { guard });
    setBusy(false);
    setQuote(null);
    if (res.ok) return onCancelled(res.data);
    // The cutoff may have passed since the quote: quote again so the loss is named before retrying.
    if (res.error.code === 'CANCEL_NOT_REFUNDABLE') await ask();
    setError(res.error);
  }

  return (
    <>
      <FormError error={error} />
      <button type="button" className="btn o" style={{ width: '100%', marginTop: 10 }} disabled={busy} onClick={() => void ask()}>
        {label}
      </button>
      {quote ? (
        <ConfirmDialog
          open
          title={t('bx.cancel.title')}
          consequence={consequenceText(t, quote)}
          confirmLabel={quote.requiresAcknowledgement ? t('bx.cancel.confirmForfeit', { value: amount(t, quote.forfeit) }) : label}
          danger
          busy={busy}
          onConfirm={() => void cancel()}
          onCancel={() => setQuote(null)}
        />
      ) : null}
    </>
  );
}
