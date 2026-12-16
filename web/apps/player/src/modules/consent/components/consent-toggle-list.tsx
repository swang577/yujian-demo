'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button, Chip, ConfirmDialog, FormError, useToasts } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import { IconCheck } from '@/components/icons';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { formatDate } from '@/lib/time';
import { grantSensitive, withdrawSensitive } from '../lib/api';
import { SENSITIVE_CATEGORIES, type SensitiveCategory } from '../lib/types';

export function ConsentToggleList({ pending }: { pending: string[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<SensitiveCategory | null>(null);
  const [withdrawDate, setWithdrawDate] = useState('');
  const [confirm, setConfirm] = useState<SensitiveCategory | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [purge, setPurge] = useState<Record<string, string>>({});
  const toasts = useToasts();
  const keys = useRef<Partial<Record<SensitiveCategory, ReturnType<typeof createActionKey>>>>({});
  const keyFor = (c: SensitiveCategory) => (keys.current[c] ??= createActionKey());
  const granted = (c: SensitiveCategory) => !pending.includes(c);

  async function grant(c: SensitiveCategory) {
    if (busy) return;
    setBusy(c);
    setError(null);
    const r = await grantSensitive(c, keyFor(c).get());
    setBusy(null);
    if (r.ok) {
      keyFor(c).renew();
      toasts.push(t('common.saved'));
      router.refresh();
    } else setError(r.error);
  }

  async function withdraw() {
    const c = confirm;
    if (!c || busy) return;
    setBusy(c);
    setError(null);
    const r = await withdrawSensitive(c, keyFor(c).get());
    setBusy(null);
    setConfirm(null);
    if (r.ok) {
      keyFor(c).renew();
      setPurge((p) => ({ ...p, [c]: r.data.purgeDueAt }));
      toasts.push(t('privacy.withdrawn', { date: formatDate(r.data.purgeDueAt, locale) }));
      router.refresh();
    } else setError(r.error);
  }

  return (
    <>
      <ul className="rows">
        {SENSITIVE_CATEGORIES.map((c) => {
          const on = granted(c);
          return (
            <li key={c} className="row row-top">
              <div className="row-main">
                <p className="row-title">
                  {t(`privacy.${c}` as DictKey)}{' '}
                  {on ? (
                    <Chip tone="ok" icon={<IconCheck size={14} />}>
                      {t('privacy.granted')}
                    </Chip>
                  ) : (
                    <Chip tone="neutral">{t('privacy.notGranted')}</Chip>
                  )}
                </p>
                <p className="row-meta">{t(`privacy.${c}.body` as DictKey)}</p>
                {purge[c] && !on ? <p className="row-meta">{t('privacy.withdrawn', { date: formatDate(purge[c], locale) })}</p> : null}
              </div>
              {on ? (
                <Button variant="secondary" onClick={() => {
                  setWithdrawDate(formatDate(new Date(Date.now() + 15 * 86_400_000).toISOString(), locale));
                  setConfirm(c);
                }} busy={busy === c}>
                  {t('privacy.withdraw')}
                </Button>
              ) : (
                <Button variant="primary" onClick={() => grant(c)} busy={busy === c}>
                  {t('privacy.grant')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <FormError error={error} />
      <ConfirmDialog
        open={confirm !== null}
        title={t('privacy.withdraw.title')}
        consequence={
          confirm === 'health_device'
            ? t('privacy.health.withdraw.confirm', { date: withdrawDate })
            : t('privacy.withdraw.confirm', { date: withdrawDate })
        }
        confirmLabel={t('privacy.withdraw')}
        danger
        busy={busy !== null}
        onConfirm={withdraw}
        onCancel={() => setConfirm(null)}
      />
      {toasts.node}
    </>
  );
}
