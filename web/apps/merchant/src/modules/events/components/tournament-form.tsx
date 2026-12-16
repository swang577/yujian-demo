'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { bff } from '@/lib/bff-client';
import { fmt, type Locale } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { Game, Sport } from '../lib/games';
import { draftFromEvent, emptyDivision, normalise, tournamentBody, tournamentProblems, type DivisionDraft, type TournamentDraft, type TournamentProblem } from '../lib/tournaments';
import { gameMessages, type GameMessages } from '../messages';
import type { VenueOption } from './game-form';

const PROBLEM: Record<TournamentProblem, keyof GameMessages> = {
  venue: 'errVenue',
  title: 'errTitle',
  time: 'errTime',
  lead: 'errLead',
  length: 'errLength',
  window: 'errWindow',
  cutoff: 'errCutoff',
  divisionName: 'errDivisionName',
  capacity: 'errCapacity',
  birth: 'errBirth',
  level: 'errLevel',
  fee: 'errFee',
};

export function TournamentForm({ locale, venues, today, event }: { locale: Locale; venues: VenueOption[]; today: string; event?: Game }) {
  const m = gameMessages(locale);
  const router = useRouter();
  const action = useAction();
  const [problems, setProblems] = useState<TournamentProblem[]>([]);
  const [leaving, setLeaving] = useState(false);
  const [draft, setDraft] = useState<TournamentDraft>(() =>
    event
      ? draftFromEvent(event)
      : { sport: venues[0]?.sports[0] ?? 'badminton', venueId: venues[0]?.id ?? '', title: '', description: '', date: today, start: '09:00', endDate: today, end: '18:00', opens: '', closes: '', cutoff: '24', divisions: [emptyDivision()] },
  );
  const frozen = Boolean(event?.hasEntries);
  // the backend refuses new times inside the withdrawal cutoff once people have signed up
  const timesLocked = frozen && Date.now() >= Date.parse(event!.startsAt) - (event!.refundCutoffHours ?? 0) * 3_600_000;
  const set = <K extends keyof TournamentDraft>(key: K, value: TournamentDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const change = (index: number, patch: Partial<DivisionDraft>) => setDraft((d) => ({ ...d, divisions: d.divisions.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  const venue = venues.find((v) => v.id === draft.venueId);
  const fencing = draft.sport === 'fencing';

  function chooseVenue(id: string) {
    const next = venues.find((v) => v.id === id);
    setDraft((d) => ({ ...d, venueId: id, sport: next && !next.sports.includes(d.sport) ? next.sports[0]! : d.sport }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    // an unchanged edit may already be past its signup window: the server judges times only when they move
    const unchanged = event ? tournamentBody(draftFromEvent(event)) : null;
    const fresh = tournamentBody(draft);
    const sameTimes = unchanged && unchanged.startsAt === fresh.startsAt && unchanged.endsAt === fresh.endsAt && unchanged.signupOpensAt === fresh.signupOpensAt && unchanged.signupClosesAt === fresh.signupClosesAt;
    const found = tournamentProblems(draft).filter((p) => !(sameTimes && (p === 'lead' || p === 'window')));
    setProblems(found);
    if (found.length > 0) return;
    const body = event ? { ...fresh, version: event.version } : fresh;
    const ok = await action.run(JSON.stringify(body), (key) => bff<{ id: string }>(event ? 'PATCH' : 'POST', event ? `events/manage/${event.id}` : 'events/manage', { body, idempotencyKey: key }));
    if (ok) {
      setLeaving(true);
      router.push(`/events/${ok.value.id}`);
      router.refresh();
    }
  }

  const input = (key: 'date' | 'start' | 'endDate' | 'end' | 'opens' | 'closes', label: string, type: string) => (
    <label className="field">
      <span>{label}</span>
      <input name={key} type={type} disabled={timesLocked} value={draft[key]} onChange={(e) => set(key, e.target.value)} />
    </label>
  );

  return (
    <form className="panel" onSubmit={submit} noValidate aria-label={event ? m.edit : m.newTournament}>
      {frozen ? <p className="notice notice-info">{m.frozen}</p> : null}
      <div className="field-row">
        <label className="field">
          <span>{m.venue}</span>
          <select name="venueId" disabled={frozen} value={draft.venueId} onChange={(e) => chooseVenue(e.target.value)}>
            {venues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{m.sport}</span>
          <select name="sport" disabled={frozen} value={draft.sport} onChange={(e) => set('sport', e.target.value as Sport)}>
            {(venue?.sports ?? []).map((s) => (
              <option key={s} value={s}>
                {m[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>{m.name}</span>
        <input name="title" maxLength={80} value={draft.title} onChange={(e) => set('title', e.target.value)} />
      </label>
      <label className="field">
        <span>{m.description}</span>
        <textarea name="description" rows={4} maxLength={2000} value={draft.description} onChange={(e) => set('description', e.target.value)} />
      </label>
      <div className="field-row">
        {input('date', m.day, 'date')}
        {input('start', m.start, 'time')}
        {input('endDate', m.endDay, 'date')}
        {input('end', m.end, 'time')}
      </div>
      <div className="field-row">
        {input('opens', m.opens, 'datetime-local')}
        {input('closes', m.closes, 'datetime-local')}
        <label className="field">
          <span>{m.cutoff}</span>
          <input name="cutoff" inputMode="numeric" disabled={frozen} value={draft.cutoff} onChange={(e) => set('cutoff', e.target.value)} />
        </label>
      </div>

      <h2>{m.divisions}</h2>
      {draft.divisions.map((raw, index) => {
        const d = normalise(raw, draft.sport);
        const n = index + 1;
        const doubles = d.discipline === 'doubles';
        const select = <K extends 'discipline' | 'genderRule' | 'entryUnit' | 'levelMin' | 'levelMax'>(key: K, label: string, options: Array<[string, string]>) => (
          <label className="field">
            <span>{label}</span>
            <select disabled={frozen} value={d[key]} onChange={(e) => change(index, { [key]: e.target.value })}>
              {options.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        );
        const levels: Array<[string, string]> = [['', m.anyLevel], ...['1', '2', '3', '4', '5'].map((v) => [v, v] as [string, string])];
        return (
          <fieldset key={raw.id ?? index} className="division">
            <legend>{fmt(m.divisionN, { n })}</legend>
            <div className="field-row">
              <label className="field">
                <span>{m.divisionName}</span>
                <input maxLength={40} disabled={frozen} value={d.name} onChange={(e) => change(index, { name: e.target.value })} />
              </label>
              {fencing ? null : select('discipline', m.type, [['singles', m.singles], ['doubles', m.doubles]])}
              {doubles ? select('entryUnit', m.unit, [['person', m.unitPerson], ['pair', m.unitPair]]) : null}
              {select('genderRule', m.gender, [['open', m.open], ['men', m.men], ['women', m.women], ...(doubles ? [['mixed', m.mixed] as [string, string]] : [])])}
              <label className="field">
                <span>{m.places}</span>
                <input inputMode="numeric" value={d.capacity} onChange={(e) => change(index, { capacity: e.target.value })} />
              </label>
            </div>
            <div className="field-row">
              <label className="field">
                <span>{m.bornFrom}</span>
                <input type="date" disabled={frozen} value={d.birthDateFrom} onChange={(e) => change(index, { birthDateFrom: e.target.value })} />
              </label>
              <label className="field">
                <span>{m.bornTo}</span>
                <input type="date" disabled={frozen} value={d.birthDateTo} onChange={(e) => change(index, { birthDateTo: e.target.value })} />
              </label>
              {fencing ? null : select('levelMin', m.levelMin, levels)}
              {fencing ? null : select('levelMax', m.levelMax, levels)}
              <label className="field">
                <span>{m.fee}</span>
                <input inputMode="decimal" placeholder={m.feeFree} disabled={frozen} value={d.fee ?? ''} onChange={(e) => change(index, { fee: e.target.value })} />
              </label>
            </div>
            {!frozen && draft.divisions.length > 1 ? (
              <button type="button" className="btn btn-sm" onClick={() => setDraft((t) => ({ ...t, divisions: t.divisions.filter((_, i) => i !== index) }))}>
                {fmt(m.dropDivision, { n })}
              </button>
            ) : null}
          </fieldset>
        );
      })}
      {!frozen && draft.divisions.length < 30 ? (
        <p>
          <button type="button" className="btn" onClick={() => set('divisions', [...draft.divisions, emptyDivision()])}>
            {m.addDivision}
          </button>
        </p>
      ) : null}
      {event ? null : <p className="help-text">{m.draftNote}</p>}
      {problems.length ? (
        <p className="notice notice-err" role="alert">
          {problems.map((p) => m[PROBLEM[p]]).join('；')}
        </p>
      ) : null}
      {action.error ? <ErrorNotice error={action.error} locale={locale} /> : null}
      <button type="submit" className="btn btn-primary" disabled={action.busy || leaving}>
        {event ? m.saveEdit : m.saveDraft}
      </button>
    </form>
  );
}
