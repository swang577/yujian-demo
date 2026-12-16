'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { Banner, Button, FormError } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { ageOn, isIsoDate, todayShanghai } from '@/lib/time';
import { createMember } from '../lib/api';
import { MEMBER_LIMIT, householdHasSelf, validateMember, type MemberFormErrors } from '../lib/member-form';
import type { HouseholdSummary, Sex } from '../lib/types';
import { MemberFields, type MemberValues } from './member-fields';

/** Create a member. Only name, sex, dateOfBirth and relationship are ever sent (R19). */
export function MemberForm({ households, initialHouseholdId }: { households: HouseholdSummary[]; initialHouseholdId?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const today = useMemo(() => todayShanghai(), []);
  const [householdId, setHouseholdId] = useState(initialHouseholdId ?? households[0]?.id ?? '');
  const [values, setValues] = useState<MemberValues>({ name: '', sex: '', dateOfBirth: '', relationship: '' });
  const [errors, setErrors] = useState<MemberFormErrors>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());

  const household = households.find((h) => h.id === householdId);
  const full = (household?.members.length ?? 0) >= MEMBER_LIMIT;
  const dobOk = isIsoDate(values.dateOfBirth) && values.dateOfBirth <= today;
  const age = dobOk ? ageOn(values.dateOfBirth, today) : null;
  const selfDisabled = householdHasSelf(household) ? 'selfTaken' : age !== null && age < 14 ? 'selfUnder14' : null;
  const showExplain = values.relationship === 'child' || (age !== null && age < 14);

  function change(patch: Partial<MemberValues>) {
    setValues((v) => {
      const next = { ...v, ...patch };
      // "myself" under 14 is not allowed: drop the choice instead of leaving an invalid one selected.
      if (next.relationship === 'self' && next.dateOfBirth && isIsoDate(next.dateOfBirth) && ageOn(next.dateOfBirth, today) < 14) next.relationship = '';
      return next;
    });
    setErrors({});
    key.current.renew();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current || full) return;
    const found = validateMember(values, today, household);
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0 || !household) return;
    inFlight.current = true;
    setBusy(true);
    const r = await createMember(
      household.id,
      { name: values.name.trim(), sex: values.sex as Sex, dateOfBirth: values.dateOfBirth, relationship: values.relationship as 'self' | 'child' },
      key.current.get(),
    );
    if (r.ok) {
      key.current.renew();
      router.push(r.data.who === 'child' || r.data.status === 'pending_consent' ? `/family/members/${r.data.id}/consent` : `/family/members/${r.data.id}`);
      router.refresh();
      return;
    }
    inFlight.current = false;
    setBusy(false);
    setError(r.error);
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {households.length > 1 ? (
        <div className="field">
          <label className="field-label" htmlFor="household">
            {t('member.household')}
          </label>
          <select id="household" className="input" value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
            {households.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="row-meta">
          {t('member.household')}: <strong>{household?.name}</strong>
        </p>
      )}
      {full ? <Banner tone="warn">{t('member.limitNote')}</Banner> : null}
      <MemberFields values={values} errors={errors} onChange={change} today={today} showRelationship selfDisabled={selfDisabled} />
      {showExplain ? (
        <Banner tone="info">
          {t('member.childExplain')} {t('member.childPending')}
        </Banner>
      ) : null}
      <FormError error={error} />
      <Button type="submit" block busy={busy} disabled={full}>
        {t('member.create')}
      </Button>
    </form>
  );
}
