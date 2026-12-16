'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { useI18n } from './i18n-provider';
import { Button, ConfirmDialog, Dialog, FormError, useToasts } from './ui';
import { ImagePicker } from './p4-images';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { newKey } from '@/lib/uuid';

type Props = {
  targetType: 'coach' | 'venue_location' | 'gear_product';
  targetId: string;
  sportId: string;
  signedIn: boolean;
  path: string;
  /** A booking of this viewer: the backend then marks the review as verified. */
  bookingId?: string;
  /** Present when editing: the form starts from the published review and saves with PATCH. */
  existing?: { id: string; rating: number; title: string | null; body: string; assetIds?: string[] };
};

export function SvcReviewForm({ targetType, targetId, sportId, signedIn, path, bookingId, existing }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const toasts = useToasts();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(existing?.rating ?? 5);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [level, setLevel] = useState('');
  const [months, setMonths] = useState('');
  const [images, setImages] = useState<string[]>(existing?.assetIds ?? []);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  /** A review waiting for moderation can still be withdrawn; it is not listed anywhere else. */
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const key = useRef(createActionKey());

  if (!signedIn) {
    return <Link href={`/login?next=${encodeURIComponent(path)}`} className="btn sm o">{t('svc.review.login')}</Link>;
  }

  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    key.current.renew();
    setError(null);
  };
  // Editing keeps the context already stored with the review.
  const valid = body.trim().length > 0 && (Boolean(existing) || (level.trim().length > 0 && Number(months) > 0));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy || uploading) return;
    setBusy(true);
    setError(null);
    const text = { rating, title: title.trim() || null, body: body.trim(), assetIds: images };
    const r = existing
      ? await apiRequest<{ id: string; status: string }>('PATCH', `reviews/${existing.id}`, text, { idempotencyKey: key.current.get() })
      : await apiRequest<{ id: string; status: string }>(
          'POST',
          'reviews',
          {
            targetType,
            targetId,
            ...text,
            context: { sportId, levelLabel: level.trim(), usageDuration: { unit: 'months', value: Number(months) } },
            ...(bookingId ? { bookingId } : {}),
          },
          { idempotencyKey: key.current.get() },
        );
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    key.current.renew();
    setOpen(false);
    if (!existing) {
      setBody('');
      setTitle('');
      setImages([]);
    }
    if (r.data?.status === 'pending_review' || r.data?.status === 'rejected') setPendingId(r.data.id);
    toasts.push(t(r.data?.status === 'pending_review' ? 'p4.review.pending' : existing ? 'p4.review.saved' : 'svc.review.done'));
    router.refresh();
  }

  async function withdraw() {
    if (!pendingId) return;
    setBusy(true);
    const r = await apiRequest('DELETE', `reviews/${pendingId}`, undefined, { idempotencyKey: newKey() });
    setBusy(false);
    setWithdrawing(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setPendingId(null);
    toasts.push(t('p4.review.withdrawn'));
    router.refresh();
  }

  return (
    <>
      <span className="svc-acts">
        <button type="button" className="btn sm o" onClick={() => setOpen(true)}>{t(existing ? 'p4.review.edit' : 'svc.review.write')}</button>
        {pendingId ? (
          <button type="button" className="lk2" onClick={() => setWithdrawing(true)}>{t('p4.review.withdraw')}</button>
        ) : null}
      </span>
      <Dialog open={open} title={t(existing ? 'p4.review.edit' : 'svc.review.write')} onClose={() => setOpen(false)}>
        <form className="svc-form" onSubmit={submit}>
          <label>
            {t('svc.review.rating')}
            <select value={rating} onChange={(e) => edit(setRating)(Number(e.target.value))}>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>{t('svc.review.stars', { n })}</option>
              ))}
            </select>
          </label>
          <label>
            {t('svc.review.title')}
            <input value={title} maxLength={120} onChange={(e) => edit(setTitle)(e.target.value)} />
          </label>
          <label>
            {t('svc.review.body')}
            <textarea rows={4} required maxLength={3000} value={body} onChange={(e) => edit(setBody)(e.target.value)} />
          </label>
          {existing ? null : (
            <>
              <label>
                {t('svc.review.level')}
                <input required maxLength={80} placeholder={t('svc.review.level.hint')} value={level} onChange={(e) => edit(setLevel)(e.target.value)} />
              </label>
              <label>
                {t('svc.review.months')}
                <input required type="number" min={1} max={600} value={months} onChange={(e) => edit(setMonths)(e.target.value)} />
              </label>
            </>
          )}
          <ImagePicker ids={images} onChange={edit(setImages)} max={6} busy={uploading} onBusy={setUploading} />
          <FormError error={error} />
          <Button type="submit" busy={busy} disabled={!valid || uploading}>{t(existing ? 'p4.review.save' : 'svc.review.submit')}</Button>
        </form>
      </Dialog>
      <ConfirmDialog
        open={withdrawing}
        title={t('p4.review.withdraw')}
        consequence={t('p4.review.withdraw.body')}
        danger
        busy={busy}
        onConfirm={() => void withdraw()}
        onCancel={() => setWithdrawing(false)}
      />
      {toasts.node}
    </>
  );
}
