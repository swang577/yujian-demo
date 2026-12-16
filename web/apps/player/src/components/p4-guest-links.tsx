'use client';

import './svc.css';
import { useState } from 'react';
import { useI18n } from './i18n-provider';
import { ConfirmDialog, FormError } from './ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { newKey } from '@/lib/uuid';

export type GuestOffer = { id: string; displayName: string; phoneLast4: string; status: string };

/** Walk-in records a venue kept under this phone number; linking them is the viewer's decision. */
export function GuestLinkOffers({ offers }: { offers: GuestOffer[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(offers);
  const [linking, setLinking] = useState<GuestOffer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function answer(offer: GuestOffer, action: 'accept' | 'decline') {
    setBusy(true);
    setError(null);
    const r = await apiRequest('POST', `front-desk/me/guest-link-offers/${offer.id}/${action}`, {}, { idempotencyKey: newKey() });
    setBusy(false);
    setLinking(null);
    if (!r.ok) return setError(r.error);
    setOpen((list) => list.filter((o) => o.id !== offer.id));
    setNotice(t(action === 'accept' ? 'p4.guest.accepted' : 'p4.guest.declined'));
  }

  if (open.length === 0 && !notice) return null;
  return (
    <section className="sec" aria-labelledby="guest-h">
      <h2 id="guest-h">{t('p4.guest.title')}</h2>
      {open.length > 0 ? <p className="soft">{t('p4.guest.body')}</p> : null}
      {open.map((o) => (
        <div key={o.id} className="svc-row">
          <div>
            <b>{t('p4.guest.item', { name: o.displayName, last4: o.phoneLast4 })}</b>
          </div>
          <span className="svc-acts">
            <button type="button" className="btn sm" disabled={busy} onClick={() => setLinking(o)}>{t('p4.guest.accept')}</button>
            <button type="button" className="btn sm o" disabled={busy} onClick={() => void answer(o, 'decline')}>{t('p4.guest.decline')}</button>
          </span>
        </div>
      ))}
      {notice ? <p role="status">{notice}</p> : null}
      <FormError error={error} />
      <ConfirmDialog
        open={linking !== null}
        title={t('p4.guest.accept')}
        consequence={linking ? t('p4.guest.confirmBody', { item: t('p4.guest.item', { name: linking.displayName, last4: linking.phoneLast4 }) }) : ''}
        busy={busy}
        onConfirm={() => linking && void answer(linking, 'accept')}
        onCancel={() => setLinking(null)}
      />
    </section>
  );
}
