'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Banner, Button, Field, FormError, useToasts } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { saveSportProfile } from '../lib/api';
import { LIMITS, fencingPayload, toFencingForm, unknownRequiredFields, validateFencing, weaponNeedsGrip, type FencingErrors, type FencingForm as Form } from '../lib/sport-forms';

export function FencingForm({ memberId, initial, schemaRequired }: { memberId: string; initial: Record<string, unknown> | null; schemaRequired: string[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [form, setForm] = useState<Form>(toFencingForm(initial));
  const [errors, setErrors] = useState<FencingErrors>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());
  const toasts = useToasts();
  const unknown = unknownRequiredFields('fencing', schemaRequired);

  const set = (patch: Partial<Form>) => {
    setForm((f) => {
      const next = { ...f, ...patch };
      if (!weaponNeedsGrip(next.weapon)) next.grip = '';
      return next;
    });
    setErrors({});
    key.current.renew();
  };
  const msg = (k: keyof FencingErrors) => (errors[k] ? t(errors[k] === 'tooLong' ? 'member.err.tooLong' : 'member.err.required') : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current || unknown.length > 0) return;
    const found = validateFencing(form);
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) return;
    inFlight.current = true;
    setBusy(true);
    const r = await saveSportProfile(memberId, 'fencing', fencingPayload(form), key.current.get());
    inFlight.current = false;
    setBusy(false);
    if (r.ok) {
      key.current.renew();
      toasts.push(t('sport.saved'));
      router.push(`/family/members/${memberId}`);
      router.refresh();
    } else setError(r.error);
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {unknown.length > 0 ? (
        <Banner tone="danger">
          <strong>{t('sport.needUpdate')}</strong>
          <br />
          {t('sport.needUpdate.hint')}
        </Banner>
      ) : null}
      <fieldset className="fieldset">
        <legend className="field-label">{t('sport.fencing.weapon')}</legend>
        <div className="seg">
          {(['foil', 'epee', 'sabre'] as const).map((w) => (
            <label key={w} className={`seg-opt${form.weapon === w ? ' is-on' : ''}`}>
              <input type="radio" name="weapon" value={w} checked={form.weapon === w} onChange={() => set({ weapon: w })} />
              <span>{t(`sport.weapon.${w}`)}</span>
            </label>
          ))}
        </div>
        {errors.weapon ? <p className="field-msg" role="alert">{msg('weapon')}</p> : null}
      </fieldset>
      <fieldset className="fieldset">
        <legend className="field-label">{t('sport.hand.fencing')}</legend>
        <div className="seg">
          {(['left', 'right'] as const).map((h) => (
            <label key={h} className={`seg-opt${form.hand === h ? ' is-on' : ''}`}>
              <input type="radio" name="hand" value={h} checked={form.hand === h} onChange={() => set({ hand: h })} />
              <span>{t(`sport.hand.${h}`)}</span>
            </label>
          ))}
        </div>
        {errors.hand ? <p className="field-msg" role="alert">{msg('hand')}</p> : null}
      </fieldset>
      {form.weapon === 'sabre' ? (
        <p className="field-hint">{t('sport.sabreNoGrip')}</p>
      ) : form.weapon ? (
        <fieldset className="fieldset">
          <legend className="field-label">{t('sport.grip')}</legend>
          <div className="seg">
            {(['french', 'pistol'] as const).map((g) => (
              <label key={g} className={`seg-opt${form.grip === g ? ' is-on' : ''}`}>
                <input type="radio" name="grip" value={g} checked={form.grip === g} onChange={() => set({ grip: g })} />
                <span>{t(`sport.grip.${g}`)}</span>
              </label>
            ))}
          </div>
          {errors.grip ? <p className="field-msg" role="alert">{msg('grip')}</p> : null}
        </fieldset>
      ) : null}
      <Field label={t('sport.lvl')} error={msg('lvl')}>
        {(a) => <input {...a} className="input" type="text" maxLength={LIMITS.lvl} value={form.lvl} onChange={(e) => set({ lvl: e.target.value })} />}
      </Field>
      <FormError error={error} />
      <Button type="submit" busy={busy} disabled={unknown.length > 0}>
        {t('common.save')}
      </Button>
      {toasts.node}
    </form>
  );
}
