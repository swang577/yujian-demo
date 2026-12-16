import Link from 'next/link';
import { IconAlert, IconCheck, IconChevronRight, SportIcon } from '@/components/icons';
import { initialOf } from '@/lib/initial';
import { Chip } from '@/components/ui';
import type { Translate } from '@/lib/i18n';
import type { MemberSummary } from '../lib/types';

/** Name is rendered as text only (R14). Status is text plus icon, never colour alone. */
export function MemberCard({ member, t, sportName }: { member: MemberSummary; t: Translate; sportName?: string }) {
  const pending = member.status === 'pending_consent';
  return (
    <li className="membercard">
      <Link href={`/family/members/${member.id}`} className="membercard-link">
        <span className="avatar avatar-lg" aria-hidden="true">
          {initialOf(member.name)}
        </span>
        <span className="membercard-main">
          <strong className="membercard-name">{member.name}</strong>
          <span className="membercard-meta">
            {member.who === 'self' ? t('member.self') : t('member.child')} · {t('member.age', { n: member.age })}
          </span>
          <span className="membercard-chips">
            {pending ? (
              <Chip tone="warn" icon={<IconAlert size={14} />}>
                {t('member.status.pending')}
              </Chip>
            ) : (
              <Chip tone="ok" icon={<IconCheck size={14} />}>
                {t('member.status.active')}
              </Chip>
            )}
            {member.sport ? (
              <Chip tone={member.sport === 'fencing' ? 'navy' : 'green'} icon={<SportIcon iconKey={member.sport === 'fencing' ? 'weapon' : member.sport} size={14} />}>
                {sportName ?? member.sport}
              </Chip>
            ) : null}
          </span>
        </span>
        <IconChevronRight size={20} />
      </Link>
    </li>
  );
}
