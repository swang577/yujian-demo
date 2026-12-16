'use client';

import { useCallback, useEffect, useState } from 'react';
import { useI18n } from './i18n-provider';
import { Dialog, FormError } from './ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { QrSvg, QR_REFRESH_MS } from '@/modules/booking/components/booking-manage';
import { isCheckInQr } from '@/modules/booking/lib/types';

/** The check-in code of one enrolled session; fetched only when asked for. */
export function ClassCode({ sessionId, memberId }: { sessionId: string; memberId: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const load = useCallback(async () => {
    const res = await apiRequest('GET', `classes/sessions/${sessionId}/check-in-qr?memberId=${memberId}`, undefined, { guard: isCheckInQr });
    if (res.ok) {
      setPayload(res.data.payload);
      setError(null);
    } else setError(res.error);
  }, [sessionId, memberId]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => void load(), QR_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [open, load]);

  return (
    <>
      <button type="button" className="btn sm o" onClick={() => { setPayload(null); setOpen(true); void load(); }}>{t('p4.class.code')}</button>
      <Dialog open={open} title={t('p4.class.codeTitle')} onClose={() => setOpen(false)}>
        {payload ? <QrSvg text={payload} label={t('bk.qr.alt')} /> : null}
        <FormError error={error} />
        <p className="booking-note">{t('p4.class.codeHint')}</p>
      </Dialog>
    </>
  );
}
