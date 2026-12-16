'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ConfirmDialog, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { yuan } from '@/modules/booking/lib/logic';
import { payOrderFor } from '../lib/pay';
import { isJob, type StringingOrder } from '../lib/types';

/** Pay an unpaid job, or cancel it while no string work has started. */
export function JobActions({ job }: { job: StringingOrder }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const cancellable = job.status === 'cancelling' || (!job.workStarted && ['awaiting_payment', 'paid', 'received'].includes(job.status));

  async function pay() {
    setBusy(true);
    setError(null);
    const order = await payOrderFor(job);
    if (order.ok) return router.push(`/order/${order.data.id}`);
    setBusy(false);
    setError(order.error);
  }

  async function cancel() {
    setBusy(true);
    setError(null);
    const res = await apiRequest('POST', `stringing/orders/${job.id}/cancel`, {}, { guard: isJob });
    setBusy(false);
    setConfirming(false);
    if (!res.ok) setError(res.error);
    router.refresh();
  }

  return (
    <>
      <FormError error={error} />
      {job.status === 'awaiting_payment' ? (
        <button type="button" className="btn" style={{ width: '100%' }} disabled={busy} onClick={() => void pay()}>{t('bk.act.pay')}</button>
      ) : null}
      {cancellable ? (
        <button type="button" className="btn o" style={{ width: '100%', marginTop: 8 }} disabled={busy} onClick={() => setConfirming(true)}>
          {t(job.status === 'cancelling' ? 'store.cancelAgain' : 'bk.order.cancel')}
        </button>
      ) : (
        <p className="booking-note">{t('store.str.noCancel')}</p>
      )}
      <ConfirmDialog
        open={confirming}
        title={t('store.cancel.title')}
        consequence={job.status === 'awaiting_payment' ? t('store.str.cancel.unpaid') : t('store.cancel.body', { price: yuan(job.totalFen - job.refundedFen) })}
        danger
        busy={busy}
        onConfirm={() => void cancel()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
