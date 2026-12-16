'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Banner, Button, Dialog, FormError } from '@/components/ui';
import { useWrite } from '../lib/use-write';

const REPORT_REASONS = ['spam', 'fraud', 'unsafe', 'abuse', 'other'] as const;

/** 举报: signed out it goes to the login page and back. */
export function ReportButton({ eventId, signedIn, loginHref }: { eventId: string; signedIn: boolean; loginHref: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [report, setReport] = useState<{ reason: (typeof REPORT_REASONS)[number]; note: string }>({ reason: 'spam', note: '' });
  const write = useWrite();
  const close = () => {
    setOpen(false);
    write.clear();
  };

  async function send() {
    const result = await write.send(`events/${eventId}/reports`, { reason: report.reason, note: report.note.trim() });
    if (result?.ok) {
      setOpen(false);
      setSent(true);
    }
  }

  if (!signedIn) {
    return (
      <Link className="btn btn-ghost" href={loginHref}>
        {t('games.report')}
      </Link>
    );
  }
  return (
    <>
      {sent ? <Banner tone="ok">{t('games.report.done')}</Banner> : null}
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
        {t('games.report')}
      </button>
      <Dialog
        open={open}
        title={t('games.report.title')}
        onClose={close}
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={write.busy}>
              {t('common.cancel')}
            </Button>
            <Button busy={write.busy} onClick={send}>
              {t('games.report.send')}
            </Button>
          </>
        }
      >
        <label className="ev-field">
          {t('games.report.reason')}
          <select value={report.reason} onChange={(e) => setReport((r) => ({ ...r, reason: e.target.value as typeof r.reason }))}>
            {REPORT_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`games.report.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="ev-field">
          {t('games.report.note')}
          <textarea rows={3} maxLength={500} value={report.note} onChange={(e) => setReport((r) => ({ ...r, note: e.target.value }))} />
        </label>
        <FormError error={write.error} />
      </Dialog>
    </>
  );
}
