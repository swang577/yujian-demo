'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Button, FormError } from '@/components/ui';
import { CLUB_SPORTS, type Venue } from '@/modules/clubs/lib/types';
import { LEVELS, draftProblems, emptyDraft, gameBody, type DraftProblem, type GameDraft } from '../lib/games';
import { useWrite } from '../lib/use-write';

export function CreateGame({ venues, venueId }: { venues: Venue[]; venueId?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const preset = venues.find((v) => v.id === venueId);
  const [draft, setDraft] = useState<GameDraft>(() => {
    const base = emptyDraft();
    if (!preset) return base;
    const sport = preset.sports.includes('badminton') ? 'badminton' : 'fencing';
    return { ...base, sport, venueId: preset.id };
  });
  const [city, setCity] = useState(preset?.cityCode ?? '');
  const [problems, setProblems] = useState<DraftProblem[]>([]);
  const [leaving, setLeaving] = useState(false);
  const write = useWrite();
  const set = <K extends keyof GameDraft>(key: K, value: GameDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const ofSport = venues.filter((v) => v.sports.includes(draft.sport));
  const cities = [...new Map(ofSport.map((v) => [v.cityCode, v.cityName]))];
  const shown = ofSport.filter((v) => !city || v.cityCode === city);
  const chosen = venues.find((v) => v.id === draft.venueId);
  const fencing = draft.sport === 'fencing';

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = draftProblems(draft);
    setProblems(found);
    if (found.length > 0) return;
    const result = await write.send<{ id: string }>('events/games', gameBody(draft));
    if (result?.ok) {
      setLeaving(true);
      router.push(`/meet/${result.data.id}?created=1`);
    }
  }

  return (
    <form className="sec ev-form" onSubmit={submit} noValidate>
      <label className="ev-field">
        {t('clubs.sport')}
        <select name="sport" value={draft.sport} onChange={(e) => (setCity(''), setDraft((d) => ({ ...d, sport: e.target.value as GameDraft['sport'], venueId: '' })))}>
          {CLUB_SPORTS.map((s) => (
            <option key={s} value={s}>
              {t(`clubs.sport.${s}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="ev-row">
        <label className="ev-field">
          {t('clubs.city')}
          <select name="city" value={city} onChange={(e) => (setCity(e.target.value), set('venueId', ''))}>
            <option value="">{t('clubs.city.all')}</option>
            {cities.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="ev-field">
          {t('games.new.venue')}
          <select name="venueId" value={draft.venueId} onChange={(e) => set('venueId', e.target.value)}>
            <option value="">{t('games.new.venue.choose')}</option>
            {shown.map((v) => (
              <option key={v.id} value={v.id}>
                {v.districtName} · {v.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="soft">
        {t('games.new.noCourt')} {chosen ? <Link href={`/venues/${chosen.id}`}>{t('clubs.book')}</Link> : null}
      </p>
      <div className="ev-row">
        <label className="ev-field">
          {t('games.date')}
          <input name="date" type="date" value={draft.date} onChange={(e) => set('date', e.target.value)} />
        </label>
        <label className="ev-field">
          {t('games.new.start')}
          <input name="start" type="time" value={draft.start} onChange={(e) => set('start', e.target.value)} />
        </label>
        <label className="ev-field">
          {t('games.new.end')}
          <input name="end" type="time" value={draft.end} onChange={(e) => set('end', e.target.value)} />
        </label>
      </div>
      <div className="ev-row">
        {fencing ? null : (
          <label className="ev-field">
            {t('games.type')}
            <select name="discipline" value={draft.discipline} onChange={(e) => set('discipline', e.target.value as GameDraft['discipline'])}>
              <option value="doubles">{t('games.type.doubles')}</option>
              <option value="singles">{t('games.type.singles')}</option>
            </select>
          </label>
        )}
        <label className="ev-field">
          {t('games.new.gender')}
          <select name="genderRule" value={draft.genderRule} onChange={(e) => set('genderRule', e.target.value as GameDraft['genderRule'])}>
            {(['open', 'men', 'women', ...(!fencing && draft.discipline === 'doubles' ? (['mixed'] as const) : [])] as const).map((g) => (
              <option key={g} value={g}>
                {t(`games.gender.${g}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="ev-field">
          {t('games.new.capacity')}
          <input name="capacity" inputMode="numeric" value={draft.capacity} onChange={(e) => set('capacity', e.target.value)} />
        </label>
      </div>
      {fencing ? null : (
        <div className="ev-row">
          {(['levelMin', 'levelMax'] as const).map((key) => (
            <label key={key} className="ev-field">
              {t(`games.new.${key}`)}
              <select name={key} value={draft[key]} onChange={(e) => set(key, e.target.value)}>
                <option value="">{t('games.level.any')}</option>
                {LEVELS.map((n) => (
                  <option key={n} value={n}>
                    {n} · {t(`sport.level.${n}`)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      <label className="ev-field">
        {t('games.new.title')}
        <input name="title" maxLength={80} value={draft.title} placeholder={t('games.new.title.hint')} onChange={(e) => set('title', e.target.value)} />
      </label>
      <label className="ev-field">
        {t('games.new.description')}
        <textarea name="description" rows={4} maxLength={2000} value={draft.description} onChange={(e) => set('description', e.target.value)} />
      </label>
      <label className="rk-ack">
        <input type="checkbox" name="ranked" checked={draft.ranked} onChange={(e) => set('ranked', e.target.checked)} />
        {t('games.ranked')}
      </label>
      <p className="soft">{t('games.ranked.hint')}</p>
      {problems.length ? (
        <p className="formerror" role="alert">
          {problems.map((p) => t(`games.problem.${p}`)).join('；')}
        </p>
      ) : null}
      <FormError error={write.error} />
      <Button type="submit" busy={write.busy || leaving}>
        {t('games.new.submit')}
      </Button>
      <p className="soft">{t('games.new.freeNote')}</p>
    </form>
  );
}
