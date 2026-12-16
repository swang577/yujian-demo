'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { Button, ConfirmDialog, FormError, useToasts } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { ageOn, todayShanghai } from '@/lib/time';
import { patchMember } from '../lib/api';
import { validateMember, type MemberFormErrors } from '../lib/member-form';
import type { Member, Sex } from '../lib/types';
import { MemberFields, type MemberValues } from './member-fields';

/** Edit name, sex and date of birth. A date-of-birth change needs an explicit confirm naming the consequence (R24, gap G8). */
export function MemberEditForm({ member, onDone }: { member: Pick<Member, 'id' | 'name' | 'sex' | 'dateOfBirth' | 'age'>; onDone?: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const today = useMemo(() => todayShanghai(), []);
  const [values, setValues] = useState<MemberValues>({ name: member.name, sex: member.sex, dateOfBirth: member.dateOfBirth, relationship: '' });
  const [errors, setErrors] = useState<MemberFormErrors>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());
  const toasts = useToasts();

  const newAge = values.dateOfBirth && !errors.dateOfBirth ? ageOn(values.dateOfBirth, today) : member.age;

  async function save() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const patch: { name?: string; sex?: Sex; dateOfBirth?: string } = {};
    if (values.name.trim() !== member.name) patch.name = values.name.trim();
    if (values.sex !== member.sex) patch.sex = values.sex as Sex;
    if (values.dateOfBirth !== member.dateOfBirth) patch.dateOfBirth = values.dateOfBirth;
    if (Object.keys(patch).length === 0) {
      inFlight.current = false;
      setBusy(false);
      onDone?.();
      return;
    }
    const r = await patchMember(member.id, patch, key.current.get());
    inFlight.current = false;
    setBusy(false);
    setConfirm(false);
    if (r.ok) {
      key.current.renew();
      toasts.push(t('common.saved'));
      router.refresh();
      onDone?.();
    } else setError(r.error);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = validateMember({ ...values, relationship: 'child' }, today);
    delete found.relationship;
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) return;
    if (values.dateOfBirth !== member.dateOfBirth) setConfirm(true);
    else void save();
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <MemberFields
        values={values}
        errors={errors}
        today={today}
        onChange={(p) => {
          setValues((v) => ({ ...v, ...p }));
          setErrors({});
          key.current.renew();
        }}
      />
      <FormError error={error} />
      <div className="actions">
        <Button type="submit" busy={busy && !confirm}>
          {t('member.save')}
        </Button>
        {onDone ? (
          <Button variant="ghost" onClick={onDone}>
            {t('common.cancel')}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm}
        title={t('member.dobChange.title')}
        consequence={t('member.dobChange.confirm', { name: values.name.trim() || member.name, old: member.age, new: newAge })}
        busy={busy}
        onConfirm={save}
        onCancel={() => setConfirm(false)}
      />
      {toasts.node}
    </form>
  );
}
