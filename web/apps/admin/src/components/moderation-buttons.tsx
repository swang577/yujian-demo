'use client';

import type { Locale } from '@aiyundong/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { moderationPlan, type ModerationDecision, type Plan } from '@/lib/forms';
import { ConfirmDialog } from './confirm-dialog';

const LABELS: Record<ModerationDecision, { zh: string; en: string }> = {
  approve: { zh: '通过', en: 'Approve' },
  reject: { zh: '驳回', en: 'Reject' },
  remove: { zh: '下架', en: 'Remove' },
};

export function ModerationButtons({
  kind,
  id,
  decisions,
  locale,
  images,
  excerpt,
}: {
  kind: 'post' | 'review';
  id: string;
  decisions: ModerationDecision[];
  locale: Locale;
  /** Attachments the moderator cannot see; null when unknown. */
  images: number | null;
  excerpt?: string;
}) {
  const en = locale === 'en';
  const router = useRouter();
  const [plan, setPlan] = useState<Plan | null>(null);
  return (
    <div className="actions start">
      {decisions.map((decision) => (
        <button
          key={decision}
          type="button"
          className={`btn sm${decision === 'approve' ? '' : ' o'}`}
          aria-label={`${en ? LABELS[decision].en : LABELS[decision].zh} ${id}`}
          onClick={() => setPlan(moderationPlan(kind, id, decision, locale, { excerpt, images }))}
        >
          {en ? LABELS[decision].en : LABELS[decision].zh}
        </button>
      ))}
      {plan ? (
        <ConfirmDialog
          plan={plan}
          locale={locale}
          onClose={() => setPlan(null)}
          onDone={() => {
            setPlan(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
