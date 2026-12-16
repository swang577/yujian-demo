'use client';

import { useEffect, useRef, useState } from 'react';
import { Banner, Button, ConfirmDialog, Field, FormError, useToasts } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { expiryFromNow, formatDate } from '@/lib/time';
import { newKey } from '@/lib/uuid';
import { createGrant, revokeGrant } from '../lib/api';
import { EXPIRY_DAYS, loadStoredGrants, saveStoredGrants, validateGrant, type GrantErrors, type StoredGrant } from '../lib/grant-form';

export function GrantPanel({ memberId, memberName, sports }: { memberId: string; memberName: string; sports: Array<{ id: string; name: string }> }) {
  const { t, locale } = useI18n();
  const [sportId, setSportId] = useState(sports[0]?.id ?? '');
  const [tenantId, setTenantId] = useState('');
  const [coachAccountId, setCoachAccountId] = useState('');
  const [days, setDays] = useState<number>(30);
  const [errors, setErrors] = useState<GrantErrors>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [grants, setGrants] = useState<StoredGrant[]>([]);
  const [revoking, setRevoking] = useState<StoredGrant | null>(null);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());
  const toasts = useToasts();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Session storage is unavailable during server rendering.
    setGrants(loadStoredGrants(window.sessionStorage, memberId));
  }, [memberId]);

  const msg = (k: keyof GrantErrors) => (errors[k] ? t(errors[k] === 'uuid' ? 'grant.uuidInvalid' : 'member.err.required') : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    const found = validateGrant({ sportId, tenantId, coachAccountId, days });
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) return;
    inFlight.current = true;
    setBusy(true);
    const r = await createGrant({ memberId, sportId, tenantId: tenantId.trim(), coachAccountId: coachAccountId.trim(), expiresAt: expiryFromNow(days) }, key.current.get());
    inFlight.current = false;
    setBusy(false);
    if (r.ok) {
      key.current.renew();
      const next = [...grants, { id: r.data.id, sportId: r.data.sportId, expiresAt: r.data.expiresAt }];
      setGrants(next);
      saveStoredGrants(window.sessionStorage, memberId, next);
      setTenantId('');
      setCoachAccountId('');
      toasts.push(t('grant.created'));
    } else setError(r.error);
  }

  async function revoke() {
    if (!revoking || busy) return;
    setBusy(true);
    const r = await revokeGrant(revoking.id, newKey());
    setBusy(false);
    if (r.ok || r.status === 404) {
      const next = grants.filter((g) => g.id !== revoking.id);
      setGrants(next);
      saveStoredGrants(window.sessionStorage, memberId, next);
      toasts.push(t('grant.revoked'));
    } else setError(r.error);
    setRevoking(null);
  }

  return (
    <div className="split">
      <section className="panel" aria-labelledby="g-new">
        <h2 id="g-new" className="sectionhead">{t('grant.create')}</h2>
        <Banner tone="info">{t('grant.explain')}</Banner>
        <form className="form" onSubmit={submit} noValidate>
          <Field label={t('grant.sport')} error={msg('sportId')}>
            {(a) => (
              <select {...a} className="input" value={sportId} onChange={(e) => { setSportId(e.target.value); key.current.renew(); }}>
                {sports.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t('grant.tenant')} hint={t('grant.tenant.hint')} error={msg('tenantId')}>
            {(a) => <input {...a} className="input input-mono" type="text" autoComplete="off" spellCheck={false} value={tenantId} onChange={(e) => { setTenantId(e.target.value); key.current.renew(); }} />}
          </Field>
          <Field label={t('grant.coach')} hint={t('grant.coach.hint')} error={msg('coachAccountId')}>
            {(a) => <input {...a} className="input input-mono" type="text" autoComplete="off" spellCheck={false} value={coachAccountId} onChange={(e) => { setCoachAccountId(e.target.value); key.current.renew(); }} />}
          </Field>
          <fieldset className="fieldset">
            <legend className="field-label">{t('grant.expiry')}</legend>
            <div className="seg">
              {EXPIRY_DAYS.map((d) => (
                <label key={d} className={`seg-opt${days === d ? ' is-on' : ''}`}>
                  <input type="radio" name="days" value={d} checked={days === d} onChange={() => { setDays(d); key.current.renew(); }} />
                  <span>{t(`grant.expiry.${d}` as DictKey)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <FormError error={error} />
          <Button type="submit" busy={busy && !revoking}>{busy && !revoking ? t('grant.creating') : t('grant.create')}</Button>
        </form>
      </section>

      <section className="panel" aria-labelledby="g-list">
        <h2 id="g-list" className="sectionhead">{t('grant.title')}</h2>
        {grants.length === 0 ? <p className="muted">{t('grant.empty')}</p> : (
          <ul className="rows">
            {grants.map((g) => (
              <li key={g.id} className="row">
                <div className="row-main">
                  <p className="row-title">{sports.find((s) => s.id === g.sportId)?.name ?? g.sportId}</p>
                  <p className="row-meta">{t('grant.expires', { date: formatDate(g.expiresAt, locale) })}</p>
                </div>
                <Button variant="secondary" onClick={() => setRevoking(g)}>{t('grant.revoke')}</Button>
              </li>
            ))}
          </ul>
        )}
        <p className="field-hint">{t('grant.listNote')}</p>
      </section>

      <ConfirmDialog
        open={revoking !== null}
        title={t('grant.revoke.title')}
        consequence={t('grant.revoke.confirm', { name: memberName })}
        confirmLabel={t('grant.revoke')}
        danger
        busy={busy}
        onConfirm={revoke}
        onCancel={() => setRevoking(null)}
      />
      {toasts.node}
    </div>
  );
}
