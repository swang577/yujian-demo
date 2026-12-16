'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Banner, Button, Field, FormError, useToasts } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { saveSportProfile } from '../lib/api';
import { LIMITS, badmintonPayload, toBadmintonForm, unknownRequiredFields, validateBadminton, type BadmintonErrors, type BadmintonForm as Form } from '../lib/sport-forms';

/** `apiLabels` are the zh labels from GET /v1/sports/badminton; English comes from the i18n table. */
export function BadmintonForm({ memberId, initial, schemaRequired, apiLabels }: { memberId: string; initial: Record<string, unknown> | null; schemaRequired: string[]; apiLabels?: Record<string, string> }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [form, setForm] = useState<Form>(toBadmintonForm(initial));
  const [errors, setErrors] = useState<BadmintonErrors>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());
  const toasts = useToasts();
  const unknown = unknownRequiredFields('badminton', schemaRequired);

  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
    key.current.renew();
  };
  const msg = (k: keyof BadmintonErrors) => (errors[k] ? t(errors[k] === 'tooLong' ? 'member.err.tooLong' : 'member.err.required') : null);
  const levelLabel = (n: number) => (locale === 'zh-CN' && apiLabels?.[String(n)]) || t(`sport.level.${n}` as DictKey);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current || unknown.length > 0) return;
    const found = validateBadminton(form);
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) return;
    inFlight.current = true;
    setBusy(true);
    const r = await saveSportProfile(memberId, 'badminton', badmintonPayload(form), key.current.get());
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
        <legend className="field-label">{t('sport.level')}</legend>
        <div className="levelctl">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={`levelctl-opt${form.level === n ? ' is-on' : ''}`}>
              <input type="radio" name="level" value={n} checked={form.level === n} onChange={() => set({ level: n })} />
              <span className="levelctl-n num">{n}</span>
              <span className="levelctl-l">{levelLabel(n)}</span>
            </label>
          ))}
        </div>
        {errors.level ? <p className="field-msg" role="alert">{msg('level')}</p> : null}
      </fieldset>
      <fieldset className="fieldset">
        <legend className="field-label">{t('sport.hand.badminton')}</legend>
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
      <Field label={t('sport.style')} hint={t('sport.style.hint')} error={msg('style')} optional>
        {(a) => <input {...a} className="input" type="text" maxLength={LIMITS.style} value={form.style} onChange={(e) => set({ style: e.target.value })} />}
      </Field>
      <Field label={t('sport.tension')} error={msg('usualTension')} optional>
        {(a) => <input {...a} className="input" type="text" maxLength={LIMITS.usualTension} value={form.usualTension} onChange={(e) => set({ usualTension: e.target.value })} />}
      </Field>
      <Field label={t('sport.racket')} error={msg('mainRacket')} optional>
        {(a) => <input {...a} className="input" type="text" maxLength={LIMITS.mainRacket} value={form.mainRacket} onChange={(e) => set({ mainRacket: e.target.value })} />}
      </Field>
      <FormError error={error} />
      <Button type="submit" busy={busy} disabled={unknown.length > 0}>
        {t('common.save')}
      </Button>
      {toasts.node}
    </form>
  );
}
