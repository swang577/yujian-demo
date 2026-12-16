'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ApiError } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { coachingApi } from '../lib/api';

export type CheckInTarget = { bookingId: string; label: string };

/** Staff check-in for one lesson; outside the time window it offers an audited override with a reason. */
export function LessonCheckIn({
  locale,
  target,
  onClose,
  onDone,
  api = coachingApi,
  title,
}: {
  locale: Locale;
  target: CheckInTarget | null;
  onClose: () => void;
  onDone: () => void;
  api?: Pick<typeof coachingApi, 'checkIn' | 'override'>;
  title?: string;
}) {
  const L = pick(locale);
  const act = useAction();
  const [reason, setReason] = useState('');
  const outside = act.error instanceof ApiError && act.error.code === 'CHECKIN_OUTSIDE_WINDOW';
  const [override, setOverride] = useState(false);
  const useReason = override || outside;

  function close() {
    act.clear();
    setReason('');
    setOverride(false);
    onClose();
  }

  async function submit() {
    if (!target) return;
    if (useReason) setOverride(true);
    const res = await act.run(`${target.bookingId}|${useReason ? reason.trim() : ''}`, (key) =>
      useReason ? api.override(target.bookingId, reason.trim(), key) : api.checkIn(target.bookingId, key),
    );
    if (res) {
      close();
      onDone();
    }
  }

  return (
    <ConfirmDialog
      locale={locale}
      open={target !== null}
      title={title ?? L('课程签到', 'Check in lesson')}
      confirmLabel={useReason ? L('填原因补签', 'Check in with reason') : L('确认签到', 'Check in')}
      busy={act.busy}
      disabled={useReason && !reason.trim()}
      error={act.error}
      onConfirm={() => void submit()}
      onClose={close}
    >
      <p>{target?.label}</p>
      {useReason ? (
        <label className="field">
          <span>{L('补签原因（会留存记录）', 'Reason (kept on record)')}</span>
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        </label>
      ) : null}
    </ConfirmDialog>
  );
}
