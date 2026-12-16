'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Chip, ConfirmDialog, Button, FormError, useToasts } from '@/components/ui';
import { IconBrowser, IconDevice } from '@/components/icons';
import { useI18n } from '@/components/i18n-provider';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import { formatDateTime } from '@/lib/time';
import { isUuid, newKey } from '@/lib/uuid';
import { logout } from '../lib/auth-client';
import type { DeviceSession } from '../lib/types';

/** The backend label is always "Unknown" (gap G3), so the row is derived from `platform` alone. */
export function platformKey(platform: string): 'sessions.web' | 'sessions.ios' | 'sessions.android' | 'sessions.unknown' {
  if (platform.startsWith('web_')) return 'sessions.web';
  if (platform === 'ios') return 'sessions.ios';
  if (platform === 'android') return 'sessions.android';
  return 'sessions.unknown';
}

export function SessionList({ sessions }: { sessions: DeviceSession[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [target, setTarget] = useState<DeviceSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const toasts = useToasts();

  async function revoke() {
    if (!target || busy || !isUuid(target.id)) return;
    setBusy(true);
    setError(null);
    if (target.current) {
      await logout();
      window.location.assign('/');
      return;
    }
    const r = await apiRequest<null>('DELETE', `auth/sessions/${target.id}`, undefined, { idempotencyKey: newKey() });
    setBusy(false);
    if (r.ok) {
      setTarget(null);
      toasts.push(t('sessions.revoked'));
      router.refresh();
    } else {
      setTarget(null);
      setError(r.error);
    }
  }

  return (
    <>
      <ul className="rows">
        {sessions.map((s) => {
          const Icon = s.platform.startsWith('web_') ? IconBrowser : IconDevice;
          return (
            <li key={s.id} className="row">
              <span className="row-icon">
                <Icon size={24} />
              </span>
              <div className="row-main">
                <p className="row-title">
                  {t(platformKey(s.platform))} {s.current ? <Chip tone="ok">{t('sessions.current')}</Chip> : null}
                </p>
                <p className="row-meta">{t('sessions.lastSeen', { date: formatDateTime(s.lastSeenAt, locale) })}</p>
              </div>
              <Button variant="secondary" onClick={() => setTarget(s)}>
                {t('sessions.revoke')}
              </Button>
            </li>
          );
        })}
      </ul>
      <FormError error={error} />
      <ConfirmDialog
        open={target !== null}
        title={t('sessions.revoke.title')}
        consequence={target?.current ? t('logout.confirm') : t('sessions.revoke.confirm')}
        confirmLabel={t('sessions.revoke')}
        danger
        busy={busy}
        onConfirm={revoke}
        onCancel={() => setTarget(null)}
      />
      {toasts.node}
    </>
  );
}
