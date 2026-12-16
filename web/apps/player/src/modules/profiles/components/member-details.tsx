'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { IconEdit } from '@/components/icons';
import { useI18n } from '@/components/i18n-provider';
import type { Member } from '../lib/types';
import { MemberEditForm } from './member-edit-form';

/** Read view of the basics with an inline edit form. */
export function MemberDetails({ member }: { member: Pick<Member, 'id' | 'name' | 'sex' | 'dateOfBirth' | 'age'> }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  if (editing) return <MemberEditForm member={member} onDone={() => setEditing(false)} />;
  return (
    <div>
      <dl className="facts">
        <div>
          <dt>{t('member.name')}</dt>
          <dd>{member.name}</dd>
        </div>
        <div>
          <dt>{t('member.sex')}</dt>
          <dd>{t(`member.sex.${member.sex}`)}</dd>
        </div>
        <div>
          <dt>{t('member.dob')}</dt>
          <dd className="num">{member.dateOfBirth}</dd>
        </div>
        <div>
          <dt>{t('member.ageLabel')}</dt>
          <dd className="num">{member.age}</dd>
        </div>
      </dl>
      <Button variant="secondary" onClick={() => setEditing(true)}>
        <IconEdit size={18} />
        {t('member.edit')}
      </Button>
    </div>
  );
}
