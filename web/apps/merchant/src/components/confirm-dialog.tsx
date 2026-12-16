'use client';

import type { ReactNode } from 'react';
import { common, type Locale } from '@/lib/i18n';
import { Dialog } from './dialog';
import { ErrorNotice } from './error-notice';

/** Names the consequence, then asks once. Errors stay inside the dialog so the action can be retried. */
export function ConfirmDialog({
  locale,
  open,
  title,
  confirmLabel,
  danger,
  busy,
  disabled,
  error,
  onConfirm,
  onClose,
  children,
}: {
  locale: Locale;
  open: boolean;
  title: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  error?: unknown;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const c = common(locale);
  return (
    <Dialog
      open={open}
      title={title}
      closeLabel={c.close}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" data-autofocus onClick={onClose}>{c.cancel}</button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || disabled} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      {children}
      {error ? <ErrorNotice error={error} locale={locale} /> : null}
    </Dialog>
  );
}
