'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { bff } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { fenToYuanString } from '@/lib/money';
import { useAction } from '@/lib/use-action';
import { draftProblems, gameBody, type Draft, type Game, type Problem, type Sport } from '../lib/games';
import { localStamp } from '../lib/tournaments';
import { gameMessages, type GameMessages } from '../messages';

export type VenueOption = { id: string; name: string; sports: Sport[] };

const PROBLEM: Record<Problem, keyof GameMessages> = { venue: 'errVenue', time: 'errTime', lead: 'errLead', capacity: 'errCapacity', level: 'errLevel', title: 'errTitle', fee: 'errFee', cutoff: 'errCutoff' };

function fromGame(game: Game): Draft {
  const d = game.divisions[0]!;
  return {
    sport: game.sportId,
    venueId: game.venueId,
    date: localStamp(game.startsAt).slice(0, 10),
    start: localStamp(game.startsAt).slice(11),
    end: localStamp(game.endsAt).slice(11),
    discipline: d.discipline,
    genderRule: d.genderRule,
    capacity: String(d.capacity),
    levelMin: d.levelMin === null ? '' : String(d.levelMin),
    levelMax: d.levelMax === null ? '' : String(d.levelMax),
    fee: d.feeFen ? fenToYuanString(d.feeFen) : '',
    cutoff: String(game.refundCutoffHours ?? 24),
    title: game.title,
    description: game.description,
  };
}

/** A new draft, or with `event` an edit of an own game. */
export function GameForm({ locale, venues, today, event }: { locale: Locale; venues: VenueOption[]; today: string; event?: Game }) {
  const m = gameMessages(locale);
  const router = useRouter();
  const action = useAction();
  const [problems, setProblems] = useState<Problem[]>([]);
  const [leaving, setLeaving] = useState(false);
  const [draft, setDraft] = useState<Draft>(event ? () => fromGame(event) : {
    sport: venues[0]?.sports[0] ?? 'badminton',
    venueId: venues[0]?.id ?? '',
    date: today,
    start: '19:00',
    end: '21:00',
    discipline: 'doubles',
    genderRule: 'open',
    capacity: '4',
    levelMin: '',
    levelMax: '',
    title: '',
    description: '',
    fee: '',
    cutoff: '24',
  });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const venue = venues.find((v) => v.id === draft.venueId);
  const fencing = draft.sport === 'fencing';

  function chooseVenue(id: string) {
    const next = venues.find((v) => v.id === id);
    setDraft((d) => ({ ...d, venueId: id, sport: next && !next.sports.includes(d.sport) ? next.sports[0]! : d.sport }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = draftProblems(draft);
    setProblems(found);
    if (found.length > 0) return;
    const fresh = gameBody(draft);
    const [division] = event?.divisions ?? [];
    // an edit keeps what this form does not show: the division's name and birth window
    const body = event
      ? { ...fresh, version: event.version, divisions: [{ ...fresh.divisions[0]!, id: division!.id, name: division!.name, birthDateFrom: division!.birthDateFrom ?? null, birthDateTo: division!.birthDateTo ?? null }] }
      : fresh;
    const ok = await action.run(JSON.stringify(body), (key) => bff<{ id: string }>(event ? 'PATCH' : 'POST', event ? `events/manage/${event.id}` : 'events/manage', { body, idempotencyKey: key }));
    if (ok) {
      setLeaving(true);
      router.push(`/events/${ok.value.id}`);
      router.refresh();
    }
  }

  const frozen = Boolean(event?.hasEntries);
  const text = (key: 'date' | 'start' | 'end', label: string, type: string) => (
    <label className="field">
      <span>{label}</span>
      <input name={key} type={type} value={draft[key]} onChange={(e) => set(key, e.target.value)} />
    </label>
  );

  return (
    <form className="panel" onSubmit={submit} noValidate aria-label={event ? m.edit : m.new}>
      <div className="field-row">
        <label className="field">
          <span>{m.venue}</span>
          <select disabled={frozen} name="venueId" value={draft.venueId} onChange={(e) => chooseVenue(e.target.value)}>
            {venues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{m.sport}</span>
          <select disabled={frozen} name="sport" value={draft.sport} onChange={(e) => set('sport', e.target.value as Sport)}>
            {(venue?.sports ?? []).map((s) => (
              <option key={s} value={s}>
                {m[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        {text('date', m.day, 'date')}
        {text('start', m.start, 'time')}
        {text('end', m.end, 'time')}
      </div>
      <div className="field-row">
        {fencing ? null : (
          <label className="field">
            <span>{m.type}</span>
            <select disabled={frozen} name="discipline" value={draft.discipline} onChange={(e) => set('discipline', e.target.value as Draft['discipline'])}>
              <option value="doubles">{m.doubles}</option>
              <option value="singles">{m.singles}</option>
            </select>
          </label>
        )}
        <label className="field">
          <span>{m.gender}</span>
          <select disabled={frozen} name="genderRule" value={draft.genderRule} onChange={(e) => set('genderRule', e.target.value as Draft['genderRule'])}>
            {(['open', 'men', 'women', ...(!fencing && draft.discipline === 'doubles' ? (['mixed'] as const) : [])] as const).map((g) => (
              <option key={g} value={g}>
                {m[g]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{m.capacity}</span>
          <input name="capacity" inputMode="numeric" value={draft.capacity} onChange={(e) => set('capacity', e.target.value)} />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          <span>{m.fee}</span>
          <input name="fee" inputMode="decimal" placeholder={m.feeFree} disabled={frozen} value={draft.fee ?? ''} onChange={(e) => set('fee', e.target.value)} />
        </label>
        <label className="field">
          <span>{m.cutoff}</span>
          <input name="cutoff" inputMode="numeric" disabled={frozen} value={draft.cutoff ?? ''} onChange={(e) => set('cutoff', e.target.value)} />
        </label>
      </div>
      {fencing ? null : (
        <div className="field-row">
          {(['levelMin', 'levelMax'] as const).map((key) => (
            <label key={key} className="field">
              <span>{m[key]}</span>
              <select disabled={frozen} name={key} value={draft[key]} onChange={(e) => set(key, e.target.value)}>
                <option value="">{m.anyLevel}</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      <label className="field">
        <span>{m.name}</span>
        <input name="title" maxLength={80} value={draft.title} onChange={(e) => set('title', e.target.value)} />
      </label>
      <label className="field">
        <span>{m.description}</span>
        <textarea name="description" rows={4} maxLength={2000} value={draft.description} onChange={(e) => set('description', e.target.value)} />
      </label>
      <p className="help-text">{frozen ? m.frozen : event ? null : m.draftNote}</p>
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
