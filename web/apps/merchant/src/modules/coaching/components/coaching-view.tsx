'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import { ApiError } from '@/lib/bff-client';
import { common, type Locale } from '@/lib/i18n';
import { pick, shortId, sportName, weaponName, WEAPONS } from '@/lib/labels';
import { fenToYuanString, formatFen, parseYuanToFen } from '@/lib/money';
import { formatInstant, hhmm, toMinutes, weekdayName } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { RescheduleDialog } from '@/modules/bookings/components/reschedule-dialog';
import { CancelDialog } from '@/modules/bookings/components/cancel-dialog';
import { coachingApi } from '../lib/api';
import { coachName, type Coach, type LessonBooking } from '../lib/types';
import { LessonCheckIn, type CheckInTarget } from './lesson-check-in';

type Editing = { coach: Coach | null };
export type LessonRow = LessonBooking & { coachProfileId: string };

export function CoachingView({
  locale,
  role,
  today,
  coaches,
  lessons,
  candidates,
  sports,
  locations,
  api = coachingApi,
}: {
  locale: Locale;
  role: string;
  today: string;
  coaches: Coach[];
  lessons: LessonRow[];
  /** active staff with the coach role, as membership ids (the staff list has no names) */
  candidates: string[];
  sports: string[];
  locations: Array<{ id: string; name: string }>;
  api?: typeof coachingApi;
}) {
  const L = pick(locale);
  const router = useRouter();
  const canManage = role === 'owner' || role === 'manager';
  const canDesk = canManage || role === 'front_desk';
  const [editing, setEditing] = useState<Editing | null>(null);
  const [hours, setHours] = useState<Coach | null>(null);
  const [checkIn, setCheckIn] = useState<CheckInTarget | null>(null);
  const [cancel, setCancel] = useState<LessonRow | null>(null);
  const [move, setMove] = useState<LessonRow | null>(null);
  const [saved, setSaved] = useState('');
  const loadAct = useAction();
  // edit from the current record, not the list snapshot
  async function edit(coach: Coach) {
    const res = await loadAct.run(coach.id, () => api.get(coach.id));
    if (res) setEditing({ coach: { ...coach, ...res.value } });
  }
  const nameOf = (id: string) => {
    const c = coaches.find((x) => x.id === id);
    return c ? coachName(c, locale) : `${L('教练', 'Coach')} · ${shortId(id)}`;
  };
  const when = (b: LessonBooking) => (b.startAt && b.endAt ? `${formatInstant(b.startAt, locale)}–${hhmm(b.endAt)}` : '—');

  return (
    <>
      <div aria-live="polite">{saved ? <div className="notice notice-ok">{saved}</div> : null}</div>
      {loadAct.error ? <ErrorNotice error={loadAct.error} locale={locale} /> : null}
      <section className="panel" aria-labelledby="co-h">
        <div className="actions spread">
          <h2 id="co-h">{L('教练档案', 'Coaches')}</h2>
          {canManage ? <button type="button" className="btn btn-primary" onClick={() => setEditing({ coach: null })}>{L('添加教练档案', 'Add coach profile')}</button> : null}
        </div>
        {coaches.length === 0 ? (
          <div className="empty">
            <b>{L('还没有教练档案', 'No coach profiles yet')}</b>
            {L('先在“员工”里邀请角色为教练的成员，再在这里建立档案。', 'Invite a member with the coach role under Staff, then create the profile here.')}
          </div>
        ) : (
          <div className="sheet table-scroll">
            <table className="stack">
              <thead>
                <tr><th>{L('教练', 'Coach')}</th><th>{L('项目', 'Sport')}</th><th>{L('区域 / 经验', 'Area / experience')}</th><th>{L('课时费', 'Hourly rate')}</th><th>{L('操作', 'Actions')}</th></tr>
              </thead>
              <tbody>
                {coaches.map((c) => (
                  <tr key={c.id}>
                    <th scope="row" data-label={L('教练', 'Coach')}>{coachName(c, locale)}{c.displayName ? <small className="help">{c.credential}</small> : null}</th>
                    <td data-label={L('项目', 'Sport')}>{[sportName(c.sportId, locale), ...(c.weapons ?? []).map((w) => weaponName(w, locale))].join(' · ')}</td>
                    <td data-label={L('区域 / 经验', 'Area / experience')}>{c.districtLabel} · {c.yearsExperience} {L('年', 'yrs')}</td>
                    <td data-label={L('课时费', 'Hourly rate')} className="num">{formatFen(c.hourlyRateFen)}</td>
                    <td data-label={L('操作', 'Actions')}>
                      {canManage ? (
                        <div className="actions">
                          <button type="button" className="btn btn-sm" aria-label={`${L('编辑', 'Edit')} ${coachName(c, locale)}`} disabled={loadAct.busy} onClick={() => void edit(c)}>{L('编辑', 'Edit')}</button>
                          <button type="button" className="btn btn-sm" aria-label={`${L('排班', 'Hours')} ${coachName(c, locale)}`} onClick={() => setHours(c)}>{L('排班', 'Hours')}</button>
                        </div>
                      ) : <small className="help">{common(locale).readonly}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="le-h">
        <h2 id="le-h">{L('未来 14 天的私教课', 'Lessons in the next 14 days')}</h2>
        <p className="sub">{L('到店约课请在“前台”办理。已取消的课不显示。', 'Book walk-ins from the Front desk. Cancelled lessons are hidden.')}</p>
        {lessons.length === 0 ? (
          <div className="empty"><b>{L('暂无私教课', 'No lessons booked')}</b></div>
        ) : (
          <div className="sheet table-scroll">
            <table className="stack">
              <thead>
                <tr><th>{L('时间', 'Time')}</th><th>{L('教练', 'Coach')}</th><th>{L('学员', 'Student')}</th><th>{L('类型', 'Type')}</th><th>{L('状态', 'Status')}</th><th>{L('操作', 'Actions')}</th></tr>
              </thead>
              <tbody>
                {lessons.map((b) => (
                  <tr key={b.id}>
                    <td data-label={L('时间', 'Time')} className="num">{when(b)}</td>
                    <td data-label={L('教练', 'Coach')}>{nameOf(b.coachProfileId)}</td>
                    <td data-label={L('学员', 'Student')}>{b.memberName || '—'}</td>
                    <td data-label={L('类型', 'Type')}>{b.lessonType === 'trial' ? L('体验课', 'Trial') : L('私教', 'Private')}</td>
                    <td data-label={L('状态', 'Status')}><span className={`chip ${b.status === 'checked_in' ? 'chip-ok' : 'chip-mute'}`}>{b.status === 'checked_in' ? L('已签到', 'Checked in') : L('待到场', 'Expected')}</span></td>
                    <td data-label={L('操作', 'Actions')}>
                      {canDesk && b.status === 'confirmed' ? (
                        <div className="actions">
                          <button type="button" className="btn btn-sm" onClick={() => setCheckIn({ bookingId: b.id, label: `${nameOf(b.coachProfileId)} · ${when(b)}` })}>{L('签到', 'Check in')}</button>
                          <button type="button" className="btn btn-sm" onClick={() => setMove(b)}>{L('改期', 'Reschedule')}</button>
                          <button type="button" className="btn btn-sm" onClick={() => setCancel(b)}>{L('取消课程', 'Cancel lesson')}</button>
                        </div>
                      ) : <small className="help">—</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <LessonCheckIn locale={locale} target={checkIn} api={api} onClose={() => setCheckIn(null)} onDone={() => router.refresh()} />
      <RescheduleDialog
        locale={locale}
        target={move ? { type: 'lesson_booking', id: move.id, label: `${nameOf(move.coachProfileId)} · ${when(move)}`, slotCount: move.slotIds.length, coachProfileId: move.coachProfileId } : null}
        onClose={() => setMove(null)}
        onDone={() => { setMove(null); setSaved(L('课程已改期。', 'Lesson moved.')); router.refresh(); }}
      />
      <CancelDialog
        locale={locale}
        target={cancel ? { type: 'lesson_booking', id: cancel.id, label: `${nameOf(cancel.coachProfileId)} · ${when(cancel)}` } : null}
        onClose={() => setCancel(null)}
        onDone={() => { setCancel(null); setSaved(L('课程已取消，时段已释放。', 'Lesson cancelled and the time released.')); router.refresh(); }}
      />
      {editing ? (
        <CoachForm locale={locale} editing={editing} candidates={candidates} sports={sports} api={api} onClose={() => setEditing(null)} onDone={() => { setEditing(null); setSaved(L('教练档案已保存。', 'Coach saved.')); router.refresh(); }} />
      ) : null}
      {hours ? (
        <HoursForm locale={locale} coach={hours} today={today} locations={locations} api={api} onClose={() => setHours(null)} onDone={() => { setHours(null); setSaved(L('排班已保存。', 'Hours saved.')); router.refresh(); }} />
      ) : null}
    </>
  );
}

function CoachForm({
  locale,
  editing,
  candidates,
  sports,
  api,
  onClose,
  onDone,
}: {
  locale: Locale;
  editing: Editing;
  candidates: string[];
  sports: string[];
  api: typeof coachingApi;
  onClose: () => void;
  onDone: () => void;
}) {
  const L = pick(locale);
  const c = editing.coach;
  const [member, setMember] = useState(candidates[0] ?? '');
  const [sport, setSport] = useState(c?.sportId ?? sports[0] ?? 'badminton');
  const [credential, setCredential] = useState(c?.credential ?? '');
  const [years, setYears] = useState(String(c?.yearsExperience ?? ''));
  const [rate, setRate] = useState(c ? fenToYuanString(c.hourlyRateFen) : '');
  const [district, setDistrict] = useState(c?.districtLabel ?? '');
  const [bio, setBio] = useState(c?.bio ?? '');
  const [weapons, setWeapons] = useState<string[]>(c?.weapons ?? []);
  const act = useAction();
  const fen = parseYuanToFen(rate);
  const valid = credential.trim() && district.trim() && /^\d{1,2}$/.test(years) && Number(years) <= 80 && fen !== null && fen > 0 && fen <= 10_000_000 && (c || member);

  async function save() {
    const body = { sportId: sport, credential: credential.trim(), yearsExperience: Number(years), hourlyRateFen: fen!, districtLabel: district.trim(), bio: bio.trim() || null, weapons: sport === 'fencing' ? weapons : [] };
    const res = await act.run(JSON.stringify([c?.id ?? member, body]), (key) =>
      c ? api.patchCoach(c.id, body, key) : api.createCoach({ ...body, staffMembershipId: member }, key),
    );
    if (res) onDone();
  }

  const duplicate = !c && act.error instanceof ApiError && act.error.code === 'CONFLICT';

  return (
    <ConfirmDialog
      locale={locale}
      open
      title={c ? L('编辑教练', 'Edit coach') : L('添加教练档案', 'Add coach profile')}
      confirmLabel={common(locale).save}
      busy={act.busy}
      disabled={!valid}
      error={duplicate ? null : act.error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      {!c && candidates.length === 0 ? <p className="notice notice-warn">{L('没有可用的教练成员。请先到“员工”邀请一位角色为教练的成员。', 'No coach members yet. Invite one with the coach role under Staff first.')}</p> : null}
      {!c && candidates.length > 0 ? (
        <label className="field">
          <span>{L('员工（教练角色）', 'Staff member (coach role)')}</span>
          <select value={member} onChange={(e) => setMember(e.target.value)}>
            {candidates.map((id) => <option key={id} value={id}>{L('成员', 'Member')} · {shortId(id)}</option>)}
          </select>
        </label>
      ) : null}
      <div className="field-row">
        <label className="field">
          <span>{L('项目', 'Sport')}</span>
          <select value={sport} onChange={(e) => setSport(e.target.value)}>
            {sports.map((s) => <option key={s} value={s}>{sportName(s, locale)}</option>)}
          </select>
        </label>
        <label className="field"><span>{L('课时费（元/小时）', 'Rate (CNY per hour)')}</span><input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
      </div>
      {sport === 'fencing' ? (
        <fieldset className="weapon-set">
          <legend>{L('剑种（用户端可按剑种筛选）', 'Weapons (players can filter by these)')}</legend>
          <div className="actions">
            {WEAPONS.map((w) => (
              <label key={w} className="check">
                <input type="checkbox" checked={weapons.includes(w)} onChange={(e) => setWeapons(e.target.checked ? [...weapons, w] : weapons.filter((x) => x !== w))} /> {weaponName(w, locale)}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <label className="field"><span>{L('资历（用户端会显示）', 'Credential (shown to players)')}</span><input value={credential} maxLength={120} onChange={(e) => setCredential(e.target.value)} /></label>
      <div className="field-row">
        <label className="field"><span>{L('教龄（年）', 'Years')}</span><input inputMode="numeric" value={years} onChange={(e) => setYears(e.target.value.trim())} /></label>
        <label className="field"><span>{L('区域', 'District')}</span><input value={district} maxLength={40} onChange={(e) => setDistrict(e.target.value)} /></label>
      </div>
      <label className="field"><span>{L('简介（选填）', 'Bio (optional)')}</span><textarea rows={3} value={bio} maxLength={2000} onChange={(e) => setBio(e.target.value)} /></label>
      {duplicate ? <p className="notice notice-err" role="alert">{L('这位成员已经有教练档案。', 'This member already has a coach profile.')}</p> : null}
    </ConfirmDialog>
  );
}

function HoursForm({
  locale,
  coach,
  today,
  locations,
  api,
  onClose,
  onDone,
}: {
  locale: Locale;
  coach: Coach;
  today: string;
  locations: Array<{ id: string; name: string }>;
  api: typeof coachingApi;
  onClose: () => void;
  onDone: () => void;
}) {
  const L = pick(locale);
  const [days, setDays] = useState<number[]>([]);
  const [start, setStart] = useState('18:00');
  const [end, setEnd] = useState('21:00');
  const [location, setLocation] = useState(locations[0]?.id ?? '');
  const act = useAction();
  const valid = days.length > 0 && location && toMinutes(end) - toMinutes(start) >= 60;

  async function save() {
    const body = {
      locationId: location,
      slotMinutes: 60,
      rules: [...days].sort().map((d) => ({ dayOfWeek: d, startLocalTime: start, endLocalTime: end, effectiveFrom: today })),
    };
    const res = await act.run(JSON.stringify([coach.id, body]), (key) => api.saveAvailability(coach.id, body, key));
    if (res) onDone();
  }

  return (
    <ConfirmDialog
      locale={locale}
      open
      title={`${L('每周排班', 'Weekly hours')} · ${coachName(coach, locale)}`}
      confirmLabel={L('覆盖并保存', 'Replace and save')}
      busy={act.busy}
      disabled={!valid}
      error={act.error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <p className="notice notice-warn">{L('保存会替换该教练现有的全部每周排班（接口无法读回旧排班）。已订的课不受影响。', 'Saving replaces all weekly hours for this coach (the current ones cannot be read back). Booked lessons stay.')}</p>
      <div className="step">{L('星期', 'Days')}</div>
      <div className="days-check">
        {[0, 1, 2, 3, 4, 5, 6].map((d) => (
          <label key={d} className="check">
            <input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} />
            {weekdayName(d, locale)}
          </label>
        ))}
      </div>
      <div className="field-row">
        <label className="field"><span>{L('开始', 'From')}</span><input type="time" step={3600} value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="field"><span>{L('结束', 'To')}</span><input type="time" step={3600} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <label className="field">
        <span>{L('授课场馆', 'Location')}</span>
        <select value={location} onChange={(e) => setLocation(e.target.value)}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
    </ConfirmDialog>
  );
}
