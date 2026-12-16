'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { common, fmt, type Locale } from '@/lib/i18n';
import { st } from '../messages';
import { CopyHoursDialog } from './copy-hours-dialog';
import { CourtCreateDialog } from './court-create-dialog';

export type HubCourt = {
  id: string;
  name: string;
  slotMinutes: number;
  displayIndex: number;
  status: string;
  hasSlots: boolean;
  today: { free: number; booked: number; blocked: number };
};

export function CourtsHub({
  locale,
  canWrite,
  today,
  locationId,
  locations,
  courts,
  stats,
}: {
  locale: Locale;
  canWrite: boolean;
  today: string;
  locationId: string;
  locations: Array<{ id: string; name: string }>;
  courts: HubCourt[];
  stats: { courts: number; openToday: number; freeToday: number; blockedToday: number };
}) {
  const t = st(locale);
  const c = common(locale);
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [copying, setCopying] = useState(false);
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);

  const statTiles = [
    [t.statCourts, stats.courts],
    [t.statOpenToday, stats.openToday],
    [t.statFreeToday, stats.freeToday],
    [t.statBlockedToday, stats.blockedToday],
  ] as const;

  return (
    <>
      <div className="pagehead" style={{ marginBottom: 12 }}>
        <div className="actions">
          {locations.length > 1 ? (
            <label className="field" style={{ margin: 0 }}>
              <span>{t.location}</span>
              <select value={locationId} onChange={(e) => router.push(`/scheduling?loc=${e.target.value}`)}>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {!canWrite ? <span className="chip chip-mute">{c.readonly}</span> : null}
        </div>
        {canWrite ? (
          <div className="actions">
            <button type="button" className="btn" onClick={() => setCopying(true)} disabled={courts.length < 2}>{t.copyOpen}</button>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>{t.courtCreate}</button>
          </div>
        ) : null}
      </div>

      <div className="stats">
        {statTiles.map(([label, n]) => (
          <div key={label} className="stat"><span>{label}</span><b className="num">{n}</b></div>
        ))}
      </div>

      <div aria-live="polite">
        {created ? (
          <div className="notice notice-ok">
            {fmt(t.courtCreated, { name: created.name })}{' '}
            <Link className="link-btn" href={`/scheduling/${created.id}`}>{t.gotoCourt}</Link>
          </div>
        ) : null}
      </div>

      {courts.length === 0 ? (
        <div className="sheet">
          <div className="empty">
            <b>{t.emptyTitle}</b>
            {canWrite ? t.emptyCanCreate : t.emptyCannot}
            {canWrite ? (
              <div><button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>{t.courtCreate}</button></div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="sheet table-scroll" style={{ marginTop: 12 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">{t.colName}</th>
                <th scope="col">{t.colOrder}</th>
                <th scope="col">{t.colSlot}</th>
                <th scope="col">{t.colStatus}</th>
                <th scope="col">{t.colToday}</th>
                <th scope="col"><span className="sr-only" style={{ position: 'absolute', left: -9999 }}>{t.setup}</span></th>
              </tr>
            </thead>
            <tbody>
              {courts.map((x) => (
                <tr key={x.id}>
                  <th scope="row" data-label={t.colName}>{x.name}</th>
                  <td data-label={t.colOrder} className="num">{x.displayIndex}</td>
                  <td data-label={t.colSlot} className="num">{fmt(t.minutes, { n: x.slotMinutes })}</td>
                  <td data-label={t.colStatus}>
                    {x.hasSlots ? <span className="chip chip-ok">{t.active}</span> : <span className="chip chip-warn">{t.noHours}</span>}
                  </td>
                  <td data-label={t.colToday} className="num">{x.today.free} / {x.today.booked} / {x.today.blocked}</td>
                  <td>
                    <Link className="link-btn" href={`/scheduling/${x.id}`} aria-label={`${t.setup} ${x.name}`}>{t.setup}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating ? (
        <CourtCreateDialog
          open
          locale={locale}
          locationId={locationId}
          courts={courts}
          onClose={() => setCreating(false)}
          onCreated={(court) => {
            setCreating(false);
            setCreated({ id: court.id, name: court.name });
            router.refresh();
          }}
        />
      ) : null}
      {copying ? (
        <CopyHoursDialog
          open
          locale={locale}
          courts={courts.map((x) => ({ id: x.id, name: x.name, hasSlots: x.hasSlots }))}
          today={today}
          onClose={() => setCopying(false)}
          onFinished={() => router.refresh()}
        />
      ) : null}
    </>
  );
}
