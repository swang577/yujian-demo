'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { yuan } from '../lib/logic';
import { isSharing, type Sharing } from '../lib/share';
import type { CourtBooking } from '../lib/types';

/** The booker's side: open places to other players, or list the whole booking for transfer. */
export function SharePanel({ booking }: { booking: CourtBooking }) {
  const { t } = useI18n();
  const router = useRouter();
  const base = `court-booking/bookings/${booking.id}`;
  const [view, setView] = useState<Sharing | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [party, setParty] = useState(4);
  const [places, setPlaces] = useState(2);
  const [price, setPrice] = useState(String(booking.totalFen / 100));
  const priceFen = /^\d{1,7}(\.\d{1,2})?$/.test(price) ? Math.round(Number(price) * 100) : 0;

  const load = useCallback(async () => {
    const res = await apiRequest('GET', `${base}/sharing`, undefined, { guard: isSharing });
    if (res.ok) setView(res.data);
    else setError(res.error);
  }, [base]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state changes after the request resolves.
    void load();
  }, [load]);

  async function send(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    const res = await apiRequest('POST', `${base}/${path}`, body, { guard: isSharing });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setView(res.data);
    router.refresh();
  }

  if (!view) return <FormError error={error} />;
  const { sharing, listing } = view;
  const wide = { width: '100%', marginTop: 8 };
  return (
    <div className="sec">
      <h2 style={{ fontSize: 17 }}>{t('bx.share.title')}</h2>
      <FormError error={error} />
      {sharing.open ? (
        <>
          <p className="booking-note" role="status">
            {t('bx.share.status', { taken: sharing.taken, places: sharing.places ?? 0, price: yuan(sharing.shareFen ?? 0) })}
          </p>
          {sharing.returnedFen > 0 ? <p className="booking-note">{t('bx.share.returned', { price: yuan(sharing.returnedFen) })}</p> : null}
          {sharing.awaitingReturnFen > 0 ? <p className="booking-note">{t('bx.share.awaiting', { price: yuan(sharing.awaitingReturnFen) })}</p> : null}
          <button type="button" className="btn o" style={wide} disabled={busy} onClick={() => void send('sharing/close', {})}>
            {t('bx.share.close')}
          </button>
        </>
      ) : listing ? (
        <>
          <p className="booking-note" role="status">{t('bx.list.status', { price: yuan(listing.priceFen) })}</p>
          <button type="button" className="btn o" style={wide} disabled={busy} onClick={() => void send('listing/withdraw', {})}>
            {t('bx.list.withdraw')}
          </button>
        </>
      ) : (
        <>
          <div className="svc-form">
            <label>
              {t('bx.share.party')}
              <input type="number" min={2} max={8} value={party} onChange={(e) => setParty(Number(e.target.value))} />
            </label>
            <label>
              {t('bx.share.places')}
              <input type="number" min={1} max={Math.max(1, party - 1)} value={places} onChange={(e) => setPlaces(Number(e.target.value))} />
            </label>
          </div>
          <p className="booking-note">{t('bx.share.each', { price: yuan(Math.floor(booking.totalFen / Math.max(2, party))) })}</p>
          <button type="button" className="btn o" style={wide} disabled={busy || places >= party || places < 1} onClick={() => void send('sharing', { partySize: party, places })}>
            {t('bx.share.open')}
          </button>
          <div className="svc-form" style={{ marginTop: 14 }}>
            <label>
              {t('bx.list.price', { max: yuan(booking.totalFen) })}
              <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </label>
          </div>
          <button type="button" className="btn o" style={wide} disabled={busy || priceFen < 1 || priceFen > booking.totalFen} onClick={() => void send('listing', { priceFen })}>
            {t('bx.list.go')}
          </button>
        </>
      )}
      <Link className="lk2" href="/court/share">{t('bx.share.browse')}</Link>
    </div>
  );
}
