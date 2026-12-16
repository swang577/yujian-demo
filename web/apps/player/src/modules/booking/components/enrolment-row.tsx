'use client';

import { ClassCode } from '@/components/p4-class-code';
import { useI18n } from '@/components/i18n-provider';
import { formatDateTime } from '@/lib/time';
import type { DictKey } from '@/lib/i18n';
import type { Enrolment } from '../lib/types';
import '@/components/svc.css';

/** `madeUp` is true when the same list holds the make-up class arranged for this leave. */
export function enrolmentState(e: Enrolment, madeUp: boolean): DictKey {
  if (e.sessionStatus === 'cancelled') return 'bx.mine.sessionCancelled';
  if (e.leaveAt) return madeUp ? 'bx.mine.made' : 'bx.mine.leave';
  if (e.status === 'cancelled') return 'bx.mine.left';
  if (e.checkedInAt) return 'bx.mine.attended';
  return 'bx.mine.enrolled';
}

export function EnrolmentRow({ item, madeUp = false, code = false }: { item: Enrolment; madeUp?: boolean; code?: boolean }) {
  const { t, locale } = useI18n();
  const usable = code && item.status === 'enrolled' && item.sessionStatus === 'scheduled' && !item.leaveAt && !item.checkedInAt;
  return (
    <div className="svc-row">
      <div>
        <b>{item.className}</b>
        <span>{[formatDateTime(item.startsAt, locale), item.locationName, t('bx.mine.member', { name: item.memberName })].filter(Boolean).join(' · ')}</span>
        <span style={{ display: 'block' }}>
          {t(enrolmentState(item, madeUp))}
          {item.makeup ? ` · ${t('bx.mine.makeup')}` : ''}
        </span>
      </div>
      {usable ? <ClassCode sessionId={item.sessionId} memberId={item.memberId} /> : null}
    </div>
  );
}
