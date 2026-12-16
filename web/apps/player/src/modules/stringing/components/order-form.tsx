'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { newKey } from '@/lib/uuid';
import { yuan } from '@/modules/booking/lib/logic';
import { payOrderFor } from '../lib/pay';
import { isJob, type VenueDetail } from '../lib/types';

export function StringingForm({ venue, members }: { venue: VenueDetail; members: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const options = venue.strings.filter((s) => s.active);
  const [stringId, setStringId] = useState(options[0]?.id ?? '');
  const option = options.find((s) => s.id === stringId);
  const [tension, setTension] = useState('24');
  const [racket, setRacket] = useState('');
  const [note, setNote] = useState('');
  const [memberId, setMemberId] = useState('');
  const [payMethod, setPayMethod] = useState<'online' | 'member_card'>('online');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const lbs = Number(tension);
  const inRange = option !== undefined && lbs >= option.tensionMinLbs && lbs <= option.tensionMaxLbs && Number.isInteger(lbs * 2);
  // The sum of the venue's two listed prices; the server refuses the order if its total differs.
  const total = option ? option.priceFen + venue.labourFeeFen : 0;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!option || !inRange || busy) return;
    setBusy(true);
    setError(null);
    const body = {
      stringOptionId: option.id,
      tensionLbs: lbs,
      racketDescription: racket.trim(),
      payMethod,
      expectedTotalFen: total,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(memberId ? { memberId } : {}),
    };
    const signature = JSON.stringify(body);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: newKey() };
    const job = await apiRequest('POST', 'stringing/orders', body, { idempotencyKey: attempt.current.key, guard: isJob });
    if (!job.ok) {
      setBusy(false);
      setError(job.error);
      if (job.error.code === 'STRINGING_PRICE_CHANGED') router.refresh();
      return;
    }
    if (payMethod === 'online') {
      const order = await payOrderFor(job.data);
      if (order.ok) return router.push(`/order/${order.data.id}`);
    }
    router.push(`/stringing/${job.data.id}`);
  }

  if (options.length === 0) return <p className="booking-note">{t('store.str.noStrings')}</p>;

  return (
    <form className="svc-form" onSubmit={(e) => void submit(e)}>
      <label>
        {t('store.str.string')}
        <select value={stringId} onChange={(e) => setStringId(e.target.value)}>
          {options.map((s) => (
            <option key={s.id} value={s.id}>{`${s.brand} ${s.name} · ${yuan(s.priceFen)}`}</option>
          ))}
        </select>
      </label>
      <label>
        {t('store.str.tension', { min: option?.tensionMinLbs ?? 0, max: option?.tensionMaxLbs ?? 0 })}
        <input type="number" step="0.5" min={option?.tensionMinLbs} max={option?.tensionMaxLbs} required value={tension} onChange={(e) => setTension(e.target.value)} />
      </label>
      <label>
        {t('store.str.racket')}
        <input required maxLength={80} value={racket} onChange={(e) => setRacket(e.target.value)} />
      </label>
      <label>
        {t('store.str.note')}
        <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {members.length ? (
        <label>
          {t('store.str.for')}
          <select value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">{t('member.self')}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="chips" role="group" aria-label={t('bx.pay.title')}>
        {(['online', 'member_card'] as const).map((m) => (
          <button key={m} type="button" className={m === payMethod ? 'on' : undefined} aria-pressed={m === payMethod} onClick={() => setPayMethod(m)}>
            {t(`bx.pay.${m}`)}
          </button>
        ))}
      </div>
      <p>
        {t('store.str.total', { labour: yuan(venue.labourFeeFen) })} <b className="num" style={{ fontSize: 22, color: 'var(--brand)' }}>{yuan(total)}</b>
      </p>
      <FormError error={error} />
      <button type="submit" className="btn" disabled={busy || !inRange || !racket.trim()} aria-busy={busy || undefined}>
        {t('store.str.submit')}
      </button>
      <p className="booking-note">{t('store.str.rules', { hours: venue.turnaroundHours, drop: venue.dropOffDays, collect: venue.collectDays })}</p>
    </form>
  );
}
