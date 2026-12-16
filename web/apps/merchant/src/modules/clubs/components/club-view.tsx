'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { bff } from '@/lib/bff-client';
import { common, fmt, type Locale } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { profileBody, profileProblems, profileValues, venueBody, venueProblems, venueValues, type ProfileProblem, type ProfileValues, type VenueProblem, type VenueValues } from '../lib/forms';
import { REGIONS } from '../lib/regions';
import { SPORTS, type MyClub, type Profile, type Sport, type UnpublishedLocation, type Venue } from '../lib/types';
import { clubMessages, type ClubMessages } from '../messages';

const PROBLEM: Record<ProfileProblem | VenueProblem, keyof ClubMessages> = {
  name: 'errName',
  sports: 'errSports',
  phone: 'errPhone',
  region: 'errRegion',
  units: 'errUnits',
};

export function unitLabel(venue: Pick<Venue, 'sports' | 'unitCount'>, m: ClubMessages): string {
  if (venue.unitCount === null) return '';
  const only = venue.sports.length === 1 ? venue.sports[0] : null;
  return fmt(only === 'badminton' ? m.courts : only === 'fencing' ? m.pistes : m.mixed, { n: venue.unitCount });
}

function status(item: { status: string; hiddenBy: string | null }, m: ClubMessages): [string, string] {
  if (item.hiddenBy === 'admin') return ['chip-danger', m.platformHidden];
  if (item.hiddenBy === 'system') return ['chip-danger', m.suspended];
  if (item.status === 'published') return ['chip-ok', m.published];
  return ['chip-mute', item.status === 'draft' ? m.draft : m.unpublished];
}

const byPlatform = (hiddenBy: string | null | undefined) => hiddenBy === 'admin' || hiddenBy === 'system';

function SportChecks({ value, onChange, m, legend, disabled }: { value: Sport[]; onChange: (next: Sport[]) => void; m: ClubMessages; legend: string; disabled?: boolean }) {
  return (
    <fieldset className="cl-sports" disabled={disabled}>
      <legend>{legend}</legend>
      {SPORTS.map((sport) => (
        <label key={sport} className="check">
          <input
            type="checkbox"
            checked={value.includes(sport)}
            onChange={(e) => onChange(SPORTS.filter((s) => (s === sport ? e.target.checked : value.includes(s))))}
          />
          <span>{m[sport]}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function ClubView({ locale, canEdit, data, fallbackName }: { locale: Locale; canEdit: boolean; data: MyClub; fallbackName: string }) {
  const m = clubMessages(locale);
  const router = useRouter();
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState<'unpublish' | Venue | null>(null);
  const [editing, setEditing] = useState<Venue | UnpublishedLocation | null>(null);
  const publishing = useAction();
  const confirm = useAction();
  const { profile, venues, unpublishedLocations } = data;

  const done = (text: string) => {
    setNotice(text);
    router.refresh();
  };

  const hasProfile = Boolean(profile?.displayName && profile.sports.length > 0);
  const hasVenue = venues.some((v) => v.status === 'published' && v.name);
  const live = profile?.status === 'published';

  async function publish() {
    setNotice('');
    const ok = await publishing.run('publish', (key) => bff('POST', 'clubs/me/publish', { idempotencyKey: key }));
    if (ok) done(m.publishedDone);
  }

  async function runConfirmed() {
    if (!confirming) return;
    const unpublish = confirming === 'unpublish';
    const ok = await confirm.run(unpublish ? 'unpublish' : confirming.locationId, (key) =>
      unpublish
        ? bff('POST', 'clubs/me/unpublish', { idempotencyKey: key })
        : bff('DELETE', `clubs/me/venues/${confirming.locationId}`, { idempotencyKey: key }),
    );
    if (!ok) return;
    setConfirming(null);
    done(unpublish ? m.unpublishedDone : m.venueHidden);
  }

  const [chip, label] = profile ? status(profile, m) : ['chip-mute', m.draft];

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{m.title}</h1>
          <p>{m.sub}</p>
        </div>
        <span className={`chip ${chip}`}>{label}</span>
      </div>
      <div aria-live="polite">{notice ? <p className="notice notice-ok">{notice}</p> : null}</div>
      {profile && byPlatform(profile.hiddenBy) ? (
        <p className="notice notice-err" role="alert">
          <b>{status(profile, m)[1]}</b> {profile.hiddenReason && profile.hiddenBy === 'admin' ? `${m.reason}: ${profile.hiddenReason}. ` : ''}
          {m.platformHint}
        </p>
      ) : null}
      {profile?.pendingText ? <p className="notice notice-warn">{m.pending}</p> : null}
      {live && !hasVenue ? <p className="notice notice-warn">{m.notListed}</p> : null}
      {!canEdit ? <p className="notice notice-info">{m.readonly}</p> : null}

      <ProfileForm key={profile?.version ?? 0} m={m} locale={locale} profile={profile} venues={venues} fallbackName={fallbackName} canEdit={canEdit} onSaved={(held) => done(held ? m.heldSaved : m.saved)} />

      <section className="panel" aria-labelledby="publish-h">
        <h2 id="publish-h">{m.publishTitle}</h2>
        <ul className="lines cl-lines">
          {(
            [
              [m.needProfile, hasProfile],
              [m.needVenue, hasVenue],
            ] as const
          ).map(([text, ok]) => (
            <li key={text}>
              <span className={`chip ${ok ? 'chip-ok' : 'chip-warn'}`}>{ok ? m.ready : m.todo}</span> {text}
            </li>
          ))}
        </ul>
        {canEdit ? (
          <div className="toolbar">
            {live ? (
              <button type="button" className="btn btn-danger" onClick={() => setConfirming('unpublish')}>
                {m.unpublish}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={publishing.busy || !hasProfile || !hasVenue || byPlatform(profile?.hiddenBy)} onClick={publish}>
                {m.publish}
              </button>
            )}
          </div>
        ) : null}
        {publishing.error ? <ErrorNotice error={publishing.error} locale={locale} /> : null}
      </section>

      <section aria-labelledby="venues-h">
        <h2 id="venues-h">{m.venues}</h2>
        <p className="help-text">{m.venuesSub}</p>
        {venues.length + unpublishedLocations.length === 0 ? (
          <div className="sheet">
            <div className="empty">{m.noLocations}</div>
          </div>
        ) : (
          <div className="sheet table-scroll">
            <table>
              <tbody>
                {venues.map((venue) => {
                  const [tone, text] = status(venue, m);
                  return (
                    <tr key={venue.locationId}>
                      <th scope="row">
                        {venue.name || venue.pendingText?.name}
                        <div className="help-text">{venue.pendingText?.addressLine ?? venue.addressLine}</div>
                      </th>
                      <td>
                        {venue.cityName} {venue.districtName}
                        <div className="help-text">{[venue.sports.map((s) => m[s]).join('、'), unitLabel(venue, m)].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td>
                        <span className={`chip ${tone}`}>{text}</span>
                        {venue.pendingText ? <div className="help-text">{m.pending}</div> : null}
                        {venue.hiddenBy === 'admin' && venue.hiddenReason ? <div className="help-text">{m.reason}: {venue.hiddenReason}</div> : null}
                      </td>
                      <td>
                        {canEdit && !byPlatform(venue.hiddenBy) ? (
                          <div className="toolbar">
                            <button type="button" className="btn btn-sm" aria-label={`${venue.status === 'published' ? m.venueEdit : m.venuePublish} ${venue.name}`} onClick={() => setEditing(venue)}>
                              {venue.status === 'published' ? m.venueEdit : m.venuePublish}
                            </button>
                            {venue.status === 'published' ? (
                              <button type="button" className="btn btn-sm" aria-label={`${m.venueHide} ${venue.name}`} onClick={() => setConfirming(venue)}>
                                {m.venueHide}
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {unpublishedLocations.map((location) => (
                  <tr key={location.locationId}>
                    <th scope="row">
                      {location.name}
                      <div className="help-text">{location.addressLine}</div>
                    </th>
                    <td />
                    <td>
                      <span className="chip chip-mute">{m.notPublished}</span>
                    </td>
                    <td>
                      {canEdit ? (
                        <button type="button" className="btn btn-sm btn-primary" aria-label={`${m.venuePublish} ${location.name}`} onClick={() => setEditing(location)}>
                          {m.venuePublish}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing ? (
        <VenueDialog
          key={editing.locationId}
          m={m}
          locale={locale}
          source={editing}
          clubSports={profile?.sports ?? []}
          onClose={() => setEditing(null)}
          onSaved={(held) => {
            setEditing(null);
            done(held ? m.venueHeld : m.venueSaved);
          }}
        />
      ) : null}

      <ConfirmDialog
        locale={locale}
        open={confirming !== null}
        title={confirming === 'unpublish' ? m.unpublishTitle : m.venueHideTitle}
        confirmLabel={confirming === 'unpublish' ? m.unpublish : m.venueHide}
        danger
        busy={confirm.busy}
        error={confirm.error}
        onConfirm={runConfirmed}
        onClose={() => {
          setConfirming(null);
          confirm.clear();
        }}
      >
        <p>{confirming === 'unpublish' ? m.unpublishBody : fmt(m.venueHideBody, { name: confirming?.name ?? '' })}</p>
      </ConfirmDialog>
    </>
  );
}

function Problems({ list, m }: { list: Array<ProfileProblem | VenueProblem>; m: ClubMessages }) {
  if (list.length === 0) return null;
  return (
    <p className="notice notice-err" role="alert">
      {list.map((p) => m[PROBLEM[p]]).join('；')}
    </p>
  );
}

function ProfileForm({
  m,
  locale,
  profile,
  venues,
  fallbackName,
  canEdit,
  onSaved,
}: {
  m: ClubMessages;
  locale: Locale;
  profile: Profile | null;
  venues: Venue[];
  fallbackName: string;
  canEdit: boolean;
  onSaved: (held: boolean) => void;
}) {
  const [values, setValues] = useState<ProfileValues>(() => profileValues(profile, fallbackName));
  const [problems, setProblems] = useState<ProfileProblem[]>([]);
  const action = useAction();
  const set = <K extends keyof ProfileValues>(key: K, value: ProfileValues[K]) => setValues((v) => ({ ...v, [key]: value }));
  const shown = venues.filter((v) => v.status === 'published' && v.name);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = profileProblems(values);
    setProblems(found);
    if (found.length > 0) return;
    const body = profileBody(values, profile);
    const ok = await action.run(JSON.stringify(body), (key) => bff<Profile>('PUT', 'clubs/me', { body, idempotencyKey: key }));
    if (ok) onSaved(ok.value.pendingText !== null);
  }

  return (
    <div className="workbench">
      <form className="panel" onSubmit={submit} noValidate aria-labelledby="profile-h">
        <h2 id="profile-h">{m.profile}</h2>
        <label className="field">
          <span>{m.name}</span>
          <input name="displayName" value={values.displayName} maxLength={60} disabled={!canEdit} onChange={(e) => set('displayName', e.target.value)} />
        </label>
        <label className="field">
          <span>{m.intro}</span>
          <textarea name="intro" rows={6} maxLength={2000} value={values.intro} disabled={!canEdit} onChange={(e) => set('intro', e.target.value)} />
        </label>
        <SportChecks m={m} legend={m.sports} value={values.sports} disabled={!canEdit} onChange={(next) => set('sports', next)} />
        <label className="field">
          <span>{m.phone}</span>
          <input name="publicPhone" type="tel" inputMode="tel" value={values.publicPhone} disabled={!canEdit} onChange={(e) => set('publicPhone', e.target.value)} />
          <small className="help-text">{m.phoneHint}</small>
        </label>
        <label className="check">
          <input type="checkbox" role="switch" checked={values.acceptsPlayerRanked} disabled={!canEdit} onChange={(e) => set('acceptsPlayerRanked', e.target.checked)} />
          <span>{m.ranked}</span>
        </label>
        <p className="help-text">{m.rankedHint}</p>
        <Problems list={problems} m={m} />
        {action.error ? <ErrorNotice error={action.error} locale={locale} /> : null}
        {canEdit ? (
          <button type="submit" className="btn btn-primary" disabled={action.busy}>
            {m.save}
          </button>
        ) : null}
      </form>
      <aside className="panel" aria-label={m.preview}>
        <h2>{m.preview}</h2>
        <h3>{values.displayName || '—'}</h3>
        <p>
          {values.sports.map((s) => (
            <span key={s} className="chip chip-mute">
              {m[s]}
            </span>
          ))}
        </p>
        <p className="prose">{values.intro}</p>
        {values.publicPhone ? <p className="num">{values.publicPhone}</p> : null}
        {shown.length === 0 ? <p className="help-text">{m.previewEmpty}</p> : null}
        <ul className="lines cl-lines">
          {shown.map((v) => (
            <li key={v.id}>
              <b>{v.name}</b>
              <div className="help-text">{[v.districtName, unitLabel(v, m)].filter(Boolean).join(' · ')}</div>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

function VenueDialog({
  m,
  locale,
  source,
  clubSports,
  onClose,
  onSaved,
}: {
  m: ClubMessages;
  locale: Locale;
  source: Venue | UnpublishedLocation;
  clubSports: Sport[];
  onClose: () => void;
  onSaved: (held: boolean) => void;
}) {
  const [values, setValues] = useState<VenueValues>(() => venueValues(source, clubSports));
  const [problems, setProblems] = useState<VenueProblem[]>([]);
  const action = useAction();
  const set = <K extends keyof VenueValues>(key: K, value: VenueValues[K]) => setValues((v) => ({ ...v, [key]: value }));
  const districts = REGIONS.find((c) => c.code === values.cityCode)?.districts ?? [];

  async function save() {
    const found = venueProblems(values);
    setProblems(found);
    if (found.length > 0) return;
    const body = venueBody(values);
    const ok = await action.run(`${source.locationId} ${JSON.stringify(body)}`, (key) =>
      bff<Venue>('PUT', `clubs/me/venues/${source.locationId}`, { body, idempotencyKey: key }),
    );
    if (ok) onSaved(ok.value.pendingText !== null);
  }

  return (
    <Dialog
      open
      title={source.name || m.venuePublish}
      closeLabel={common(locale).close}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {common(locale).cancel}
          </button>
          <button type="button" className="btn btn-primary" disabled={action.busy} onClick={save}>
            {m.venuePublish}
          </button>
        </>
      }
    >
      <div className="field-row">
        <label className="field">
          <span>{m.city}</span>
          <select name="cityCode" value={values.cityCode} onChange={(e) => setValues((v) => ({ ...v, cityCode: e.target.value, districtCode: '' }))}>
            <option value="">{m.choose}</option>
            {REGIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{m.district}</span>
          <select name="districtCode" value={values.districtCode} disabled={!values.cityCode} onChange={(e) => set('districtCode', e.target.value)}>
            <option value="">{m.choose}</option>
            {districts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="help-text">{m.regionHint}</p>
      <SportChecks m={m} legend={m.sports} value={values.sports} onChange={(next) => set('sports', next)} />
      <label className="field">
        <span>{m.units}</span>
        <input name="unitCount" inputMode="numeric" value={values.unitCount} onChange={(e) => set('unitCount', e.target.value)} />
      </label>
      <label className="field">
        <span>{m.note}</span>
        <textarea name="note" rows={3} maxLength={500} value={values.note} onChange={(e) => set('note', e.target.value)} />
      </label>
      <Problems list={problems} m={m} />
      {action.error ? <ErrorNotice error={action.error} locale={locale} /> : null}
    </Dialog>
  );
}
