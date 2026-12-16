'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { routePost } from '@/lib/client-api';
import { initialOf } from '@/lib/initial';
import type { MemberSummary } from '@/modules/profiles/lib/types';
import { useI18n } from './i18n-provider';

/** The demo's row of family member pills on "我的". */
export function MemberPills({ members, activeId }: { members: MemberSummary[]; activeId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function choose(memberId: string) {
    if (memberId === activeId) return;
    setBusy(true);
    const r = await routePost('/api/member', { memberId });
    if (r.ok) router.refresh();
    setBusy(false);
  }

  return (
    <div className="mems" role="group" aria-label={t('switcher.label')}>
      {members.map((m) => (
        <button key={m.id} type="button" className={m.id === activeId ? 'on' : undefined} aria-pressed={m.id === activeId} disabled={busy} onClick={() => void choose(m.id)}>
          <span className="av" aria-hidden="true" style={{ background: m.sport === 'badminton' ? '#0B7A5C' : '#17324F' }}>
            {initialOf(m.name)}
          </span>
          <span>
            <b>{m.name}</b>
            <small>{m.status === 'pending_consent' ? t('switcher.pending') : t('member.age', { n: m.age })}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
