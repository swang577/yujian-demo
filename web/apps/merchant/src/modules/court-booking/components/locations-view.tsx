'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { KeyHolder } from '@/lib/idempotency';
import { common, fmt, type Locale } from '@/lib/i18n';
import { useCooldown } from '@/lib/use-cooldown';
import { courtBookingApi } from '../lib/api';
import type { LocationDto } from '../lib/types';
import { cbt } from '../messages';

export function LocationsView({
  locale,
  tenantId,
  canWrite,
  locations,
  api = courtBookingApi,
}: {
  locale: Locale;
  tenantId: string;
  canWrite: boolean;
  locations: LocationDto[];
  api?: Pick<typeof courtBookingApi, 'addLocation'>;
}) {
  const t = cbt(locale);
  const c = common(locale);
  const router = useRouter();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [codes, setCodes] = useState({ provinceCode: '', cityCode: '', districtCode: '', postalCode: '' });
  const [primary, setPrimary] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [added, setAdded] = useState<string | null>(null);
  const keys = useRef(new KeyHolder());
  const cooldown = useCooldown();

  const n = name.trim();
  const a = address.trim();
  const errs = {
    name: n.length < 1 || n.length > 80 ? t.locErr.name : null,
    address: a.length < 1 || a.length > 200 ? t.locErr.address : null,
    codes: Object.values(codes).some((x) => x.trim().length > 12) ? t.locErr.code : null,
  };
  const invalid = !!(errs.name || errs.address || errs.codes);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setAdded(null);
    if (invalid) return;
    setBusy(true);
    setError(null);
    const body = {
      name: n,
      addressLine: a,
      ...Object.fromEntries(Object.entries(codes).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, v.trim()])),
      isPrimary: primary,
    };
    try {
      await api.addLocation(tenantId, body, keys.current.keyFor(JSON.stringify(body)));
      keys.current.reset();
      setAdded(n);
      setName('');
      setAddress('');
      setCodes({ provinceCode: '', cityCode: '', districtCode: '', postalCode: '' });
      setPrimary(false);
      setTouched(false);
      router.refresh();
    } catch (err) {
      setError(err);
      if (err instanceof ApiError && err.code === 'RATE_LIMITED') cooldown.trigger();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="panel" aria-labelledby="loc-h">
        <h2 id="loc-h">{t.locTitle}</h2>
        <p className="sub">{t.locSub}</p>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
          {locations.map((l) => (
            <li key={l.id} className="panel" style={{ margin: 0, padding: '12px 16px' }}>
              <div className="actions">
                <b>{l.name}</b>
                {l.isPrimary ? <span className="chip chip-ok">{t.locPrimary}</span> : null}
              </div>
              <div style={{ color: 'var(--ink-soft)', fontSize: 14 }}>{l.addressLine}</div>
              {l.provinceCode || l.cityCode || l.districtCode ? (
                <small className="help num">{[l.provinceCode, l.cityCode, l.districtCode].filter(Boolean).join(' / ')}</small>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="notice notice-info">{t.locReadonly}</div>
      </section>

      {canWrite ? (
        <section className="panel" aria-labelledby="locadd-h">
          <h2 id="locadd-h">{t.locAdd}</h2>
          <form onSubmit={submit} noValidate style={{ maxWidth: 560 }}>
            <div className="field">
              <label htmlFor="loc-name">{t.locName}</label>
              <input id="loc-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} aria-invalid={touched && errs.name ? true : undefined} aria-describedby="loc-name-e" />
              {touched && errs.name ? <small id="loc-name-e" className="err" role="alert">{errs.name}</small> : null}
            </div>
            <div className="field">
              <label htmlFor="loc-addr">{t.locAddress}</label>
              <input id="loc-addr" value={address} maxLength={240} onChange={(e) => setAddress(e.target.value)} aria-invalid={touched && errs.address ? true : undefined} aria-describedby="loc-addr-e" />
              {touched && errs.address ? <small id="loc-addr-e" className="err" role="alert">{errs.address}</small> : <small id="loc-addr-e" className="help">{t.locAddressHelp}</small>}
            </div>
            <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
              <legend style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{t.locCodes}</legend>
              <div className="field-row">
                {(
                  [
                    ['provinceCode', t.locProvince],
                    ['cityCode', t.locCity],
                    ['districtCode', t.locDistrict],
                    ['postalCode', t.locPostal],
                  ] as const
                ).map(([k, label]) => (
                  <div key={k} className="field" style={{ margin: 0 }}>
                    <label htmlFor={`loc-${k}`}>{label}</label>
                    <input id={`loc-${k}`} value={codes[k]} onChange={(e) => setCodes({ ...codes, [k]: e.target.value })} />
                  </div>
                ))}
              </div>
              {touched && errs.codes ? <small className="err" role="alert">{errs.codes}</small> : null}
            </fieldset>
            <label className="check">
              <input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} />
              <span>{t.locMakePrimary}<small className="help">{t.locPrimaryWarn}</small></span>
            </label>
            {error ? (
              error instanceof ApiError && error.code === 'GEOCODE_FAILED' ? (
                <div className="notice notice-err" role="alert">{t.locGeocode}</div>
              ) : (
                <ErrorNotice error={error} locale={locale} />
              )
            ) : null}
            <div aria-live="polite">{added ? <div className="notice notice-ok">{fmt(t.locAdded, { name: added })}</div> : null}</div>
            <div className="actions" style={{ marginTop: 12 }}>
              <button type="submit" className="btn btn-primary" disabled={busy || cooldown.locked}>{busy ? t.confirmSaving : t.locSubmit}</button>
            </div>
          </form>
        </section>
      ) : (
        <p className="help"><span className="chip chip-mute">{c.readonly}</span> {t.locNoAccess}</p>
      )}
    </>
  );
}
