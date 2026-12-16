'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button, Field, FormError, useToasts } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { saveBody, type BodyInput } from '../lib/api';
import { BODY_LIMITS, classifyBody, parseDecimal, type AgeGroup, type BodyClass, type BodyField } from '../lib/body';

type Values = Record<BodyField, string>;
const FIELDS: Array<{ field: BodyField; label: 'body.height' | 'body.weight' | 'body.foot'; api: keyof BodyInput }> = [
  { field: 'height', label: 'body.height', api: 'heightCm' },
  { field: 'weight', label: 'body.weight', api: 'weightKg' },
  { field: 'foot', label: 'body.foot', api: 'footLengthCm' },
];

/** Hard limits block submit (the backend stores absurd values, gap G5); unusual values only warn. */
export function BodyForm({ memberId, ageGroup, current }: { memberId: string; ageGroup: AgeGroup; current: { height: number | null; weight: number | null; foot: number | null } }) {
  const { t } = useI18n();
  const router = useRouter();
  const [values, setValues] = useState<Values>({ height: '', weight: '', foot: '' });
  const [errors, setErrors] = useState<Partial<Record<BodyField | 'form', string>>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());
  const toasts = useToasts();

  function classify(field: BodyField): BodyClass | 'empty' | 'nan' {
    const parsed = parseDecimal(values[field]);
    if (parsed === undefined) return 'empty';
    if (parsed === null) return 'nan';
    return classifyBody(field, parsed, ageGroup);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    const next: typeof errors = {};
    const input: BodyInput = {};
    let provided = 0;
    for (const { field, api } of FIELDS) {
      const parsed = parseDecimal(values[field]);
      if (parsed === undefined) continue;
      provided += 1;
      if (parsed === null) next[field] = t('body.notNumber');
      else if (classifyBody(field, parsed, ageGroup) === 'block') next[field] = t('body.hard');
      else input[api] = parsed;
    }
    if (provided === 0) next.form = t('body.nothing');
    setErrors(next);
    setError(null);
    if (Object.keys(next).length > 0) return;
    inFlight.current = true;
    setBusy(true);
    const r = await saveBody(memberId, input, key.current.get());
    inFlight.current = false;
    setBusy(false);
    if (r.ok) {
      key.current.renew();
      setValues({ height: '', weight: '', foot: '' });
      toasts.push(t('common.saved'));
      router.refresh();
    } else setError(r.error);
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {FIELDS.map(({ field, label }) => {
        const state = classify(field);
        const cur = current[field];
        return (
          <Field key={field} label={t(label)} error={errors[field] ?? null} hint={cur !== null ? `${t('body.latest')}: ${cur}` : undefined}>
            {(a) => (
              <>
                <input
                  {...a}
                  className="input input-num"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  min={BODY_LIMITS[field].min}
                  max={BODY_LIMITS[field].max}
                  value={values[field]}
                  onChange={(e) => {
                    setValues((v) => ({ ...v, [field]: e.target.value }));
                    setErrors({});
                    key.current.renew();
                  }}
                />
                {state === 'warn' && !errors[field] ? (
                  <p className="field-msg field-msg-warn" role="status">
                    {t('body.warn')}
                  </p>
                ) : null}
              </>
            )}
          </Field>
        );
      })}
      {errors.form ? (
        <p className="field-msg" role="alert">
          {errors.form}
        </p>
      ) : null}
      <p className="field-hint">{t('body.sourceNote')}</p>
      <FormError error={error} />
      <Button type="submit" busy={busy}>
        {t('common.save')}
      </Button>
      {toasts.node}
    </form>
  );
}
