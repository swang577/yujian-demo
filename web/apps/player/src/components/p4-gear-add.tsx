'use client';

import './svc.css';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { useI18n } from './i18n-provider';
import { Button, Dialog, FormError } from './ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { todayShanghai } from '@/lib/time';

type Props = { product: { id: string; sportId: string; name: string }; members: Array<{ id: string; name: string }>; activeMemberId: string; sizes: string[] };

/** Records a catalogue product as something a member owns (gear locker, `productId` variant). */
export function AddToLocker({ product, members, activeMemberId, sizes }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [memberId, setMemberId] = useState(activeMemberId);
  const [size, setSize] = useState(sizes[0] ?? '');
  const [since, setSince] = useState(() => todayShanghai());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const key = useRef(createActionKey());

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await apiRequest(
      'POST',
      `gear-locker/members/${memberId}/items`,
      { productId: product.id, sportId: product.sportId, sizeLabel: size, sinceDate: since, usageHours: 0, healthPercent: 100 },
      { idempotencyKey: key.current.get() },
    );
    setBusy(false);
    if (!r.ok) return setError(r.error);
    key.current.renew();
    setOpen(false);
    setDone(true);
  }

  return (
    <>
      <button type="button" className="btn o" onClick={() => { setDone(false); setError(null); setOpen(true); }}>{t('p4.gear.locker')}</button>
      {done ? (
        <p role="status">
          {t('p4.gear.lockerDone')} · <Link href="/me#locker">{t('p4.gear.lockerView')}</Link>
        </p>
      ) : null}
      <Dialog open={open} title={t('p4.gear.lockerTitle')} onClose={() => setOpen(false)}>
        <form className="svc-form" onSubmit={save}>
          <p><b>{product.name}</b></p>
          <label>
            {t('svc.class.member')}
            <select value={memberId} onChange={(e) => { setMemberId(e.target.value); key.current.renew(); }}>
              {members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
          <label>
            {t('svc.locker.size')}
            <input maxLength={40} value={size} onChange={(e) => { setSize(e.target.value); key.current.renew(); }} />
          </label>
          <label>
            {t('svc.locker.since')}
            <input type="date" required max={todayShanghai()} value={since} onChange={(e) => { setSince(e.target.value); key.current.renew(); }} />
          </label>
          <FormError error={error} />
          <Button type="submit" busy={busy}>{t('svc.locker.save')}</Button>
        </form>
      </Dialog>
    </>
  );
}
