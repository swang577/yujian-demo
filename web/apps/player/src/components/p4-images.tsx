'use client';

import './svc.css';
import { useState } from 'react';
import { useI18n } from './i18n-provider';
import { FormError, Spinner } from './ui';
import { readCookie } from '@/lib/client-api';
import { CSRF_COOKIE, CSRF_HEADER } from '@/lib/cookies';
import { parseApiError, type ApiError } from '@/lib/errors';
import { IMAGE_TYPES, imageProblem } from '@/lib/media';
import { isUuid } from '@/lib/uuid';

async function upload(file: File): Promise<{ assetId: string } | { error: ApiError }> {
  const problem = imageProblem(file);
  if (problem) return { error: { code: problem } };
  try {
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      headers: { 'content-type': file.type, [CSRF_HEADER]: readCookie(CSRF_COOKIE) },
      body: file,
      credentials: 'same-origin',
    });
    const payload: unknown = await res.json().catch(() => null);
    const assetId = (payload as { assetId?: unknown } | null)?.assetId;
    return res.ok && isUuid(assetId) ? { assetId } : { error: parseApiError(payload) };
  } catch {
    return { error: { code: 'NETWORK' } };
  }
}

export function ImagePicker({ ids, onChange, max, busy, onBusy }: { ids: string[]; onChange: (ids: string[]) => void; max: number; busy: boolean; onBusy: (busy: boolean) => void }) {
  const { t } = useI18n();
  const [error, setError] = useState<ApiError | null>(null);

  async function pick(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []).slice(0, max - ids.length);
    input.value = '';
    if (files.length === 0) return;
    setError(null);
    onBusy(true);
    let next = ids;
    for (const file of files) {
      const result = await upload(file);
      if ('error' in result) {
        setError(result.error);
        break;
      }
      next = [...next, result.assetId];
      onChange(next);
    }
    onBusy(false);
  }

  return (
    <div>
      <div className="p4-imgs">
        {ids.map((id, i) => (
          <figure key={id}>
            <img src={`/api/media/${id}?variant=thumb`} alt={t('p4.img.alt', { n: i + 1 })} />
            <button type="button" className="lk2" onClick={() => onChange(ids.filter((x) => x !== id))}>
              {t('p4.img.remove', { n: i + 1 })}
            </button>
          </figure>
        ))}
      </div>
      {ids.length < max ? (
        <label>
          {t('p4.img.add')}
          <input type="file" accept={IMAGE_TYPES.join(',')} multiple disabled={busy} onChange={(e) => void pick(e.currentTarget)} />
        </label>
      ) : null}
      {busy ? (
        <p role="status">
          <Spinner /> {t('p4.img.uploading')}
        </p>
      ) : null}
      <p className="svc-note">{t('p4.img.note', { n: max })}</p>
      <FormError error={error} />
    </div>
  );
}

/** Only the uploader may read an asset today, so others get an honest count instead of broken images. */
export function AttachedImages({ ids, mine }: { ids: string[] | undefined; mine: boolean }) {
  const { t } = useI18n();
  if (!ids?.length) return null;
  if (!mine) return <p className="svc-note">{t('p4.img.hidden', { n: ids.length })}</p>;
  return (
    <div className="p4-imgs">
      {ids.map((id, i) => (
        <img key={id} src={`/api/media/${id}?variant=thumb`} alt={t('p4.img.alt', { n: i + 1 })} />
      ))}
    </div>
  );
}
