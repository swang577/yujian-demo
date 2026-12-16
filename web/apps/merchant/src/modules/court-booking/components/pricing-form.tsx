'use client';

import { useMemo, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { KeyHolder } from '@/lib/idempotency';
import { formatFen } from '@/lib/money';
import { common, type Locale } from '@/lib/i18n';
import { fromMinutes, weekdayMon0 } from '@/lib/shanghai';
import { useCooldown } from '@/lib/use-cooldown';
import { courtBookingApi } from '../lib/api';
import { pricingProbeDates } from '../lib/dates';
import { priceByStart } from '../lib/infer-pricing';
import { previewPrice, validatePricing, type PricingForm as Form } from '../lib/pricing-preview';
import { cbt } from '../messages';

type ServerTable = { weekday: Map<number, number>; weekend: Map<number, number> };

export function PricingForm({
  locale,
  canWrite,
  locationId,
  today,
  initial,
  hours,
  api = courtBookingApi,
}: {
  locale: Locale;
  canWrite: boolean;
  locationId: string;
  today: string;
  initial: Form;
  hours: number[]; // slot start minutes shown as rows
  api?: Pick<typeof courtBookingApi, 'grid' | 'savePricing'>;
}) {
  const t = cbt(locale);
  const c = common(locale);
  const [f, setF] = useState<Form>(initial);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [server, setServer] = useState<ServerTable | null | 'empty'>(null);
  const keys = useRef(new KeyHolder());
  const cooldown = useCooldown();
  const v = useMemo(() => validatePricing(f), [f]);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setF({ ...f, [k]: e.target.value });
    setSaved(false);
    setServer(null);
  };

  const rows = hours.length > 0 ? hours : Array.from({ length: 13 }, (_, i) => (9 + i) * 60);
  const cfg = v.config;
  const cells = cfg ? rows.map((m) => ({ m, wd: previewPrice(cfg, 0, m), we: previewPrice(cfg, 5, m) })) : [];
  const all = cells.flatMap((x) => [x.wd, x.we]);
  const lo = all.length ? Math.min(...all) : 0;
  const hi = all.length ? Math.max(...all) : 0;
  const cls = (p: number) => (p === lo && lo !== hi ? 'lo' : p === hi && lo !== hi ? 'hi' : undefined);
  const promoOver = v.ok && f.promoEnd > '18:00';

  async function save() {
    if (!v.body || !cfg) return;
    setBusy(true);
    setError(null);
    try {
      await api.savePricing(locationId, v.body, keys.current.keyFor(JSON.stringify(v.body)));
      keys.current.reset();
      setConfirm(false);
      setSaved(true);
      const probe = pricingProbeDates(today);
      const [a, b] = await Promise.all([api.grid(locationId, probe.weekday), api.grid(locationId, probe.saturday)]);
      const wd = priceByStart(a);
      const we = priceByStart(b);
      setServer(wd.size === 0 && we.size === 0 ? 'empty' : { weekday: wd, weekend: we });
    } catch (e) {
      setError(e);
      setConfirm(false);
      if (e instanceof ApiError && e.code === 'RATE_LIMITED') cooldown.trigger();
    } finally {
      setBusy(false);
    }
  }

  let mismatch = false;
  if (server && server !== 'empty' && cfg) {
    const probe = pricingProbeDates(today);
    for (const [m, p] of server.weekday) if (previewPrice(cfg, weekdayMon0(probe.weekday), m) !== p) mismatch = true;
    for (const [m, p] of server.weekend) if (previewPrice(cfg, weekdayMon0(probe.saturday), m) !== p) mismatch = true;
  }
  const serverRows = server && server !== 'empty' ? [...new Set([...server.weekday.keys(), ...server.weekend.keys()])].sort((a, b) => a - b) : [];
  const fieldErr = (k: keyof Form) => (v.errors[k] ? t.priceErr[v.errors[k]!] : undefined);
  const inp = (k: keyof Form, label: string, extra: object = {}, help?: string) => (
    <div className="field">
      <label htmlFor={`pf-in-${k}`}>{label}</label>
      <input id={`pf-in-${k}`} value={f[k]} onChange={set(k)} disabled={!canWrite} aria-invalid={fieldErr(k) ? true : undefined} aria-describedby={`pf-${k}`} {...extra} />
      {fieldErr(k) ? <small id={`pf-${k}`} className="err" role="alert">{fieldErr(k)}</small> : help ? <small id={`pf-${k}`} className="help">{help}</small> : null}
    </div>
  );

  return (
    <>
      <div className="price-grid">
        <section className="panel" aria-labelledby="pf-h">
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <h2 id="pf-h">{t.priceTitle}</h2>
            {!canWrite ? <span className="chip chip-mute">{c.readonly}</span> : null}
          </div>
          <p className="sub">{t.priceSub}</p>
          {inp('base', t.priceBase, { inputMode: 'decimal' }, t.priceBaseHelp)}
          {inp('peak', t.pricePeak, { inputMode: 'decimal' }, t.priceMultHelp)}
          {inp('promo', t.pricePromo, { inputMode: 'decimal' }, t.priceMultHelp)}
          <div className="field-row" role="group" aria-label={t.priceWindow}>
            {inp('promoStart', t.priceWinStart, { type: 'time', step: 1800 })}
            {inp('promoEnd', t.priceWinEnd, { type: 'time', step: 1800 })}
          </div>
          <p className="help">{t.priceFixed}</p>
          {canWrite ? (
            <div className="actions">
              <button type="button" className="btn btn-primary" disabled={!v.ok || busy || cooldown.locked} onClick={() => setConfirm(true)}>
                {busy ? t.confirmSaving : t.priceSave}
              </button>
            </div>
          ) : null}
          {error ? (
            error instanceof ApiError && error.status === 403 && error.code === 'FORBIDDEN' ? (
              <div className="notice notice-err" role="alert">{t.priceNotVenue} / {c.noAccess}</div>
            ) : (
              <ErrorNotice error={error} locale={locale} />
            )
          ) : null}
          <div aria-live="polite">{saved ? <div className="notice notice-ok">{t.priceSaved}</div> : null}</div>
        </section>

        <section className="panel" aria-labelledby="pe-h">
          <h2 id="pe-h">{t.priceEstimate}</h2>
          <div className="notice notice-info">{t.priceRules}</div>
          {promoOver ? <div className="notice notice-warn">{t.pricePeakOver}</div> : null}
          {cfg ? (
            <>
              <p className="help" style={{ marginTop: 10 }}>
                <span className="chip chip-ok">{t.priceLowest} {formatFen(lo)}</span> <span className="chip chip-warn">{t.priceHighest} {formatFen(hi)}</span>
              </p>
              <div className="table-scroll">
                <table className="est" aria-label={t.priceEstimate}>
                  <thead>
                    <tr>
                      <th scope="col">{t.priceHour}</th>
                      <th scope="col">{t.priceWeekday}</th>
                      <th scope="col">{t.priceWeekend}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cells.map((x) => (
                      <tr key={x.m}>
                        <th scope="row" style={{ textAlign: 'left', fontWeight: 500 }}>{fromMinutes(x.m)}</th>
                        <td className={cls(x.wd)}>{formatFen(x.wd)}</td>
                        <td className={cls(x.we)}>{formatFen(x.we)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="rest">{t.priceErr.base}</p>
          )}
          <p className="help">{t.priceEstimateNote}</p>
        </section>
      </div>

      {server ? (
        <section className="panel" aria-labelledby="ps-h">
          <h2 id="ps-h">{t.priceServer}</h2>
          {server === 'empty' ? (
            <div className="notice notice-warn">{t.priceNoGrid}</div>
          ) : (
            <>
              <p className="sub">{t.priceServerNote}</p>
              {mismatch ? <div className="notice notice-err" role="alert">{t.priceMismatch}</div> : <div className="notice notice-ok">{t.priceMatch}</div>}
              <div className="table-scroll">
                <table className="est" aria-label={t.priceServer}>
                  <thead>
                    <tr><th scope="col">{t.priceHour}</th><th scope="col">{t.priceWeekday}</th><th scope="col">{t.priceWeekend}</th></tr>
                  </thead>
                  <tbody>
                    {serverRows.map((m) => (
                      <tr key={m}>
                        <th scope="row" style={{ textAlign: 'left', fontWeight: 500 }}>{fromMinutes(m)}</th>
                        <td>{server.weekday.has(m) ? formatFen(server.weekday.get(m)!) : '–'}</td>
                        <td>{server.weekend.has(m) ? formatFen(server.weekend.get(m)!) : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : null}

      <Dialog
        open={confirm}
        title={t.priceConfirmTitle}
        closeLabel={c.close}
        onClose={() => setConfirm(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirm(false)}>{c.cancel}</button>
            <button type="button" className="btn btn-primary" data-autofocus disabled={busy} onClick={save}>{busy ? t.confirmSaving : t.priceSave}</button>
          </>
        }
      >
        <p>{t.priceConfirm}</p>
      </Dialog>
    </>
  );
}
