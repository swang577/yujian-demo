'use client';

import { Field } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { DictKey } from '@/lib/i18n';
import type { MemberFormErrors } from '../lib/member-form';

export type MemberValues = { name: string; sex: string; dateOfBirth: string; relationship: string };

const ERR_KEY: Record<string, DictKey> = {
  required: 'member.err.required',
  tooLong: 'member.err.tooLong',
  invalidDate: 'member.err.invalidDate',
  future: 'member.err.future',
  selfUnder14: 'member.selfUnder14',
  selfTaken: 'member.selfTaken',
};

export function MemberFields({
  values,
  errors,
  onChange,
  today,
  showRelationship,
  selfDisabled,
}: {
  values: MemberValues;
  errors: MemberFormErrors;
  onChange: (patch: Partial<MemberValues>) => void;
  today: string;
  showRelationship?: boolean;
  /** Reason key when "myself" cannot be chosen (already exists or under 14). */
  selfDisabled?: 'selfTaken' | 'selfUnder14' | null;
}) {
  const { t } = useI18n();
  const err = (k: keyof MemberFormErrors) => (errors[k] ? t(ERR_KEY[errors[k] as string]) : null);
  return (
    <>
      <Field label={t('member.name')} error={err('name')}>
        {(a) => <input {...a} className="input" type="text" maxLength={80} autoComplete="off" value={values.name} onChange={(e) => onChange({ name: e.target.value })} />}
      </Field>

      <fieldset className="fieldset" aria-describedby={errors.sex ? 'sex-err' : undefined}>
        <legend className="field-label">{t('member.sex')}</legend>
        <div className="seg">
          {(['male', 'female', 'unspecified'] as const).map((s) => (
            <label key={s} className={`seg-opt${values.sex === s ? ' is-on' : ''}`}>
              <input type="radio" name="sex" value={s} checked={values.sex === s} onChange={() => onChange({ sex: s })} />
              <span>{t(`member.sex.${s}` as DictKey)}</span>
            </label>
          ))}
        </div>
        {errors.sex ? (
          <p id="sex-err" className="field-msg" role="alert">
            {t('member.err.required')}
          </p>
        ) : null}
      </fieldset>

      <Field label={t('member.dob')} hint={t('member.dob.hint')} error={err('dateOfBirth')}>
        {(a) => <input {...a} className="input" type="date" max={today} value={values.dateOfBirth} onChange={(e) => onChange({ dateOfBirth: e.target.value })} />}
      </Field>

      {showRelationship ? (
        <fieldset className="fieldset" aria-describedby="rel-note">
          <legend className="field-label">{t('member.relationship')}</legend>
          <div className="seg">
            <label className={`seg-opt${values.relationship === 'self' ? ' is-on' : ''}${selfDisabled ? ' is-disabled' : ''}`}>
              <input type="radio" name="relationship" value="self" disabled={Boolean(selfDisabled)} checked={values.relationship === 'self'} onChange={() => onChange({ relationship: 'self' })} />
              <span>{t('member.self')}</span>
            </label>
            <label className={`seg-opt${values.relationship === 'child' ? ' is-on' : ''}`}>
              <input type="radio" name="relationship" value="child" checked={values.relationship === 'child'} onChange={() => onChange({ relationship: 'child' })} />
              <span>{t('member.child')}</span>
            </label>
          </div>
          {selfDisabled ? (
            <p className="field-msg field-msg-info" role="status">
              {t(ERR_KEY[selfDisabled])}
            </p>
          ) : null}
          {errors.relationship && !selfDisabled ? (
            <p className="field-msg" role="alert">
              {t(ERR_KEY[errors.relationship])}
            </p>
          ) : null}
          <p id="rel-note" className="field-hint">
            {t('member.adultNote')}
          </p>
        </fieldset>
      ) : null}
    </>
  );
}
