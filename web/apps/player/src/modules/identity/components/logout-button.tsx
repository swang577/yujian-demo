'use client';

import { useState } from 'react';
import { Button, ConfirmDialog } from '@/components/ui';
import { IconLogout } from '@/components/icons';
import { useI18n } from '@/components/i18n-provider';
import { INVITE_STORE } from '@/modules/events/lib/tournaments';
import { logout } from '../lib/auth-client';

export function LogoutButton({ className }: { className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    await logout();
    // the next account in this tab must not be offered this one's invitation
    sessionStorage.removeItem(INVITE_STORE);
    window.location.assign('/');
  }
  return (
    <>
      <Button variant="ghost" className={className} onClick={() => setOpen(true)}>
        <IconLogout size={20} />
        {t('logout')}
      </Button>
      <ConfirmDialog open={open} title={t('logout.title')} consequence={t('logout.confirm')} confirmLabel={t('logout')} busy={busy} onConfirm={run} onCancel={() => setOpen(false)} />
    </>
  );
}
