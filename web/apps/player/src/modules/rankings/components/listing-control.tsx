'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { ConfirmDialog, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';

type Mode = 'named' | 'anonymous';

/** 榜单显示. Changing how someone appears publicly is confirmed first; the server's public name is shown. */
export function ListingControl({ memberId, name, minor, mode, publicName }: { memberId: string; name: string; minor: boolean; mode: 'default' | Mode; publicName: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, setPending] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [shown, setShown] = useState({ mode, publicName });
  // default: minors are anonymous, adults show their display name
  const current: Mode = shown.mode === 'default' ? (minor ? 'anonymous' : 'named') : shown.mode;

  async function confirm() {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    const result = await apiRequest<{ mode: Mode; publicName: string }>('PUT', `rankings/members/${memberId}/listing`, { mode: pending });
    setBusy(false);
    setPending(null);
    if (!result.ok) return setError(result.error);
    setShown(result.data);
    router.refresh();
  }

  const label = (value: Mode) => t(value === 'anonymous' ? 'rk.listing.anonymous' : minor ? 'rk.listing.surname' : 'rk.listing.named');
  return (
    <fieldset className="rk-listing">
      <legend>{t('rk.listing')}</legend>
      {(['anonymous', 'named'] as const).map((value) => (
        <label key={value}>
          <input type="radio" name={`listing-${memberId}`} checked={current === value} disabled={busy} onChange={() => setPending(value)} />
          {label(value)}
        </label>
      ))}
      <p className="soft" aria-live="polite">
        {t('rk.listing.now', { name: shown.publicName })}
      </p>
      <FormError error={error} />
      <ConfirmDialog
        open={pending !== null}
        title={t('rk.listing.title', { name })}
        consequence={t(pending === 'anonymous' ? 'rk.listing.hide' : minor ? 'rk.listing.show.minor' : 'rk.listing.show')}
        confirmLabel={t('rk.listing.confirm')}
        busy={busy}
        onConfirm={() => void confirm()}
        onCancel={() => setPending(null)}
      />
    </fieldset>
  );
}
