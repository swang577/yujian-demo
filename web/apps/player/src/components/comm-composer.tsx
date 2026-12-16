'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { useI18n } from './i18n-provider';
import { Button, Dialog, FormError, useToasts } from './ui';
import { ImagePicker } from './p4-images';
import { apiRequest } from '@/lib/client-api';
import { POST_TYPES, type PostType } from '@/lib/comm-types';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';

type ComposerProps = { signedIn: boolean; sportId: string | null; link?: { type: 'gear_product'; id: string }; path?: string };

export function CommComposer({ signedIn, sportId, link, path = '/community' }: ComposerProps) {
  const { t } = useI18n();
  const router = useRouter();
  const toasts = useToasts();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<PostType>('experience');
  const [sport, setSport] = useState(sportId ?? '');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const key = useRef(createActionKey());

  if (!signedIn) {
    return <Link href={`/login?next=${encodeURIComponent(path)}`} className="btn sm">{t('comm.publishLogin')}</Link>;
  }

  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    key.current.renew();
    setError(null);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim() || busy || uploading) return;
    setBusy(true);
    setError(null);
    const r = await apiRequest<{ id: string; status: string }>(
      'POST',
      'community/posts',
      { type, sportId: sport || null, ...(title.trim() ? { title: title.trim() } : {}), body: body.trim(), ...(images.length ? { assetIds: images } : {}), ...(link ? { links: [link] } : {}) },
      { idempotencyKey: key.current.get() },
    );
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    key.current.renew();
    setOpen(false);
    setTitle('');
    setBody('');
    setImages([]);
    toasts.push(t(r.data.status === 'published' ? 'comm.compose.done' : 'comm.compose.pending'));
    router.refresh();
  }

  return (
    <>
      <button type="button" className="btn sm" onClick={() => { setSport(sportId ?? ''); setOpen(true); }}>{t('comm.publish')}</button>
      <Dialog open={open} title={t('comm.compose.title')} onClose={() => setOpen(false)}>
        <form className="svc-form" onSubmit={submit}>
          <label>
            {t('comm.compose.type')}
            <select value={type} onChange={(e) => edit(setType)(e.target.value as PostType)}>
              {POST_TYPES.map((p) => (
                <option key={p} value={p}>{t(`comm.type.${p}` as DictKey)}</option>
              ))}
            </select>
          </label>
          <label>
            {t('comm.compose.sport')}
            <select value={sport} onChange={(e) => edit(setSport)(e.target.value)}>
              <option value="">{t('comm.compose.noSport')}</option>
              <option value="fencing">{t('nav.fencing')}</option>
              <option value="badminton">{t('nav.badminton')}</option>
            </select>
          </label>
          <label>
            {t('comm.compose.heading')}
            <input value={title} maxLength={120} onChange={(e) => edit(setTitle)(e.target.value)} />
          </label>
          <label>
            {t('comm.compose.body')}
            <textarea required rows={6} maxLength={5000} value={body} onChange={(e) => edit(setBody)(e.target.value)} />
          </label>
          <ImagePicker ids={images} onChange={edit(setImages)} max={9} busy={uploading} onBusy={setUploading} />
          <FormError error={error} />
          <Button type="submit" busy={busy} disabled={!body.trim() || uploading}>{t('comm.compose.submit')}</Button>
        </form>
      </Dialog>
      {toasts.node}
    </>
  );
}
