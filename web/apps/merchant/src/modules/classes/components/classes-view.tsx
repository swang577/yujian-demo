'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { common, type Locale } from '@/lib/i18n';
import { pick, sportName, weaponName, WEAPONS } from '@/lib/labels';
import { formatInstant, hhmm, weekdayName } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { coachName, type Coach } from '@/modules/coaching/lib/types';
import { classesApi } from '../lib/api';
import { scheduleText, weeklyRule, type ClassSession, type ClassTemplate } from '../lib/types';
import { RosterDialog } from './roster-dialog';
import { SessionChangeDialog, type SessionChange } from './session-change-dialog';

export function ClassesView({
  locale,
  role,
  today,
  templates,
  sessions,
  coaches,
  locations,
  api = classesApi,
}: {
  locale: Locale;
  role: string;
  today: string;
  templates: ClassTemplate[];
  sessions: ClassSession[];
  coaches: Coach[];
  locations: Array<{ id: string; name: string }>;
  api?: typeof classesApi;
}) {
  const L = pick(locale);
  const router = useRouter();
  const canManage = role === 'owner' || role === 'manager';
  const [form, setForm] = useState<{ template: ClassTemplate | null } | null>(null);
  const [archive, setArchive] = useState<ClassTemplate | null>(null);
  const [session, setSession] = useState<{ id: string; title: string } | null>(null);
  const [saved, setSaved] = useState('');
  const [change, setChange] = useState<SessionChange | null>(null);
  const [openedAt] = useState(() => Date.now());
  const archiveAct = useAction();
  const template = (id: string) => templates.find((t) => t.id === id);
  const coachOf = (id: string) => {
    const c = coaches.find((x) => x.id === id);
    return c ? coachName(c, locale) : '—';
  };

  // an archived class is no longer in the template list; its empty sessions are noise, booked ones still need a roster
  const listed = sessions.filter((s) => s.enrolledCount > 0 || templates.some((t) => t.id === s.templateId));
  async function setStatus(t: ClassTemplate, status: 'active' | 'archived') {
    const res = await archiveAct.run(`${t.id}|${status}`, (key) => api.patchTemplate(t.id, { status }, key));
    if (res) {
      setArchive(null);
      setSaved(status === 'archived' ? L('班课已停开。', 'Class archived.') : L('班课已恢复。', 'Class restored.'));
      router.refresh();
    }
  }

  return (
    <>
      <div aria-live="polite">{saved ? <div className="notice notice-ok">{saved}</div> : null}</div>
      <section className="panel" aria-labelledby="tp-h">
        <div className="actions spread">
          <h2 id="tp-h">{L('班课', 'Classes')}</h2>
          {canManage ? <button type="button" className="btn btn-primary" onClick={() => setForm({ template: null })}>{L('开新班课', 'New class')}</button> : null}
        </div>
        {templates.length === 0 ? (
          <div className="empty"><b>{L('还没有班课', 'No classes yet')}</b>{L('开班后，未来的课次会自动生成。', 'Sessions are generated once a class is created.')}</div>
        ) : (
          <div className="sheet table-scroll">
            <table className="stack">
              <thead><tr><th>{L('班名', 'Class')}</th><th>{L('时间', 'Schedule')}</th><th>{L('教练', 'Coach')}</th><th>{L('人数上限', 'Capacity')}</th><th>{L('状态', 'Status')}</th><th>{L('操作', 'Actions')}</th></tr></thead>
              <tbody>
                {templates.map((t) => (
                  <tr key={t.id}>
                    <th scope="row" data-label={L('班名', 'Class')}>{t.name}<small className="help">{sportName(t.sportId, locale)}{t.weapon ? ` · ${weaponName(t.weapon, locale)}` : ''} · {t.levelLabel}</small></th>
                    <td data-label={L('时间', 'Schedule')}>{scheduleText(t, locale)}</td>
                    <td data-label={L('教练', 'Coach')}>{coachOf(t.coachProfileId)}</td>
                    <td data-label={L('人数上限', 'Capacity')} className="num">{t.capacity}</td>
                    <td data-label={L('状态', 'Status')}><span className={`chip ${t.status === 'active' ? 'chip-ok' : 'chip-mute'}`}>{t.status === 'active' ? L('开班中', 'Active') : L('已停开', 'Archived')}</span></td>
                    <td data-label={L('操作', 'Actions')}>
                      {canManage ? (
                        <div className="actions">
                          <button type="button" className="btn btn-sm" aria-label={`${L('编辑', 'Edit')} ${t.name}`} onClick={() => setForm({ template: t })}>{L('编辑', 'Edit')}</button>
                          <button type="button" className="btn btn-sm" aria-label={`${t.status === 'active' ? L('停开', 'Archive') : L('恢复', 'Restore')} ${t.name}`} onClick={() => { archiveAct.clear(); setArchive(t); }}>{t.status === 'active' ? L('停开', 'Archive') : L('恢复', 'Restore')}</button>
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

      <section className="panel" aria-labelledby="se-h">
        <h2 id="se-h">{L('未来 4 周的课次', 'Sessions in the next 4 weeks')}</h2>
        <p className="sub">{L('点“名单”可签到、查看和调整学员课包。', 'Open the roster to check members in and see their packages.')}</p>
        {listed.length === 0 ? (
          <div className="empty"><b>{L('暂无课次', 'No sessions')}</b></div>
        ) : (
          <div className="sheet table-scroll">
            <table className="stack">
              <thead><tr><th>{L('时间', 'Time')}</th><th>{L('班名', 'Class')}</th><th>{L('报名', 'Enrolled')}</th><th>{L('名单', 'Roster')}</th></tr></thead>
              <tbody>
                {listed.map((s) => {
                  const title = `${template(s.templateId)?.name ?? L('班课', 'Class')} · ${formatInstant(s.startsAt, locale)}–${hhmm(s.endsAt)}`;
                  return (
                    <tr key={s.id}>
                      <td data-label={L('时间', 'Time')} className="num">{formatInstant(s.startsAt, locale)}–{hhmm(s.endsAt)}</td>
                      <td data-label={L('班名', 'Class')}>{template(s.templateId)?.name ?? L('已停开的班课', 'Archived class')}</td>
                      <td data-label={L('报名', 'Enrolled')} className="num">{s.enrolledCount} / {s.capacity}</td>
                      <td data-label={L('名单', 'Roster')}>
                        <div className="actions">
                          <button type="button" className="btn btn-sm" aria-label={`${L('名单', 'Roster')} ${title}`} onClick={() => setSession({ id: s.id, title })}>{L('名单', 'Roster')}</button>
                          {canManage && Date.parse(s.endsAt) > openedAt ? (
                            <>
                              <button type="button" className="btn btn-sm" aria-label={`${L('改期', 'Move')} ${title}`} onClick={() => setChange({ kind: 'move', title, id: s.id, startsAt: s.startsAt, endsAt: s.endsAt })}>{L('改期', 'Move')}</button>
                              <button type="button" className="btn btn-sm" aria-label={`${L('停课', 'Cancel')} ${title}`} onClick={() => setChange({ kind: 'cancel', title, id: s.id, startsAt: s.startsAt, endsAt: s.endsAt })}>{L('停课', 'Cancel')}</button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <SessionChangeDialog locale={locale} change={change} api={api} onClose={() => setChange(null)} onDone={(text) => { setChange(null); setSaved(text); router.refresh(); }} />
      <RosterDialog locale={locale} role={role} session={session} api={api} onClose={() => setSession(null)} onDone={() => router.refresh()} />
      <ConfirmDialog
        locale={locale}
        open={archive !== null}
        danger={archive?.status === 'active'}
        title={archive?.status === 'active' ? L('停开这个班课？', 'Archive this class?') : L('恢复这个班课？', 'Restore this class?')}
        confirmLabel={L('确认', 'Confirm')}
        busy={archiveAct.busy}
        error={archiveAct.error}
        onConfirm={() => archive && void setStatus(archive, archive.status === 'active' ? 'archived' : 'active')}
        onClose={() => setArchive(null)}
      >
        <p>{archive?.name}</p>
        <p>{archive?.status === 'active' ? L('停开后不再生成新课次；已经排出且有人报名的课次仍会保留。', 'No new sessions are generated. Sessions with enrolments are kept.') : L('恢复后会重新生成课次。', 'Sessions are generated again.')}</p>
      </ConfirmDialog>
      {form ? (
        <ClassForm locale={locale} template={form.template} today={today} coaches={coaches} locations={locations} api={api} onClose={() => setForm(null)} onDone={() => { setForm(null); setSaved(L('班课已保存。', 'Class saved.')); router.refresh(); }} />
      ) : null}
    </>
  );
}

function ClassForm({
  locale,
  template,
  today,
  coaches,
  locations,
  api,
  onClose,
  onDone,
}: {
  locale: Locale;
  template: ClassTemplate | null;
  today: string;
  coaches: Coach[];
  locations: Array<{ id: string; name: string }>;
  api: typeof classesApi;
  onClose: () => void;
  onDone: () => void;
}) {
  const L = pick(locale);
  const [name, setName] = useState(template?.name ?? '');
  const [level, setLevel] = useState(template?.levelLabel ?? '');
  const [capacity, setCapacity] = useState(String(template?.capacity ?? 8));
  const [description, setDescription] = useState(template?.description ?? '');
  const [weapon, setWeapon] = useState(template?.weapon ?? '');
  const [coachId, setCoachId] = useState(coaches[0]?.id ?? '');
  const [location, setLocation] = useState(locations[0]?.id ?? '');
  const [day, setDay] = useState(5);
  const [time, setTime] = useState('14:00');
  const [minutes, setMinutes] = useState('90');
  const act = useAction();
  const coach = coaches.find((c) => c.id === coachId);
  const cap = Number(capacity);
  const length = Number(minutes);
  const valid =
    name.trim() && level.trim() && Number.isInteger(cap) && cap >= 1 && cap <= 500 &&
    (template || (coach && location && /^\d{2}:\d{2}$/.test(time) && Number.isInteger(length) && length >= 15 && length <= 360));

  async function save() {
    const base = { name: name.trim(), levelLabel: level.trim(), capacity: cap, ...(description.trim() ? { description: description.trim() } : {}) };
    const fencing = (template?.sportId ?? coach?.sportId) === 'fencing';
    const body = template ? { ...base, ...(fencing ? { weapon: weapon || null } : {}) } : { ...base, ...(fencing && weapon ? { weapon } : {}), sportId: coach!.sportId, coachProfileId: coach!.id, locationId: location, rrule: weeklyRule([day]), startLocalTime: time, durationMinutes: length, effectiveFrom: today };
    const res = await act.run(JSON.stringify([template?.id, body]), (key) =>
      template ? api.patchTemplate(template.id, body as Parameters<typeof api.patchTemplate>[1], key) : api.createTemplate(body as Parameters<typeof api.createTemplate>[0], key),
    );
    if (res) onDone();
  }

  return (
    <ConfirmDialog locale={locale} open title={template ? L('编辑班课', 'Edit class') : L('开新班课', 'New class')} confirmLabel={template ? common(locale).save : L('开班', 'Create')} busy={act.busy} disabled={!valid} error={act.error} onConfirm={() => void save()} onClose={onClose}>
      {!template && coaches.length === 0 ? <p className="notice notice-warn">{L('请先在“教练”页面添加教练档案。', 'Add a coach profile first.')}</p> : null}
      <label className="field"><span>{L('班名', 'Name')}</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
      <div className="field-row">
        <label className="field"><span>{L('水平', 'Level')}</span><input value={level} maxLength={40} onChange={(e) => setLevel(e.target.value)} /></label>
        <label className="field"><span>{L('人数上限', 'Capacity')}</span><input inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value.trim())} /></label>
      </div>
      {template ? (
        <p className="help-text">{L('上课时间不能在这里修改；需要换时间时请停开后另开新班。', 'The time cannot be changed here; archive and create a new class.')}</p>
      ) : (
        <>
          <div className="field-row">
            <label className="field"><span>{L('教练', 'Coach')}</span><select value={coachId} onChange={(e) => setCoachId(e.target.value)}>{coaches.map((c) => <option key={c.id} value={c.id}>{coachName(c, locale)} · {sportName(c.sportId, locale)}</option>)}</select></label>
            <label className="field"><span>{L('场馆', 'Location')}</span><select value={location} onChange={(e) => setLocation(e.target.value)}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          </div>
          <div className="field-row">
            <label className="field"><span>{L('每周', 'Weekday')}</span><select value={day} onChange={(e) => setDay(Number(e.target.value))}>{[0, 1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{weekdayName(d, locale)}</option>)}</select></label>
            <label className="field"><span>{L('开始时间', 'Start')}</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
            <label className="field"><span>{L('时长（分钟）', 'Minutes')}</span><input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.trim())} /></label>
          </div>
        </>
      )}
      {(template?.sportId ?? coach?.sportId) === 'fencing' ? (
        <label className="field">
          <span>{L('剑种', 'Weapon')}</span>
          <select value={weapon} onChange={(e) => setWeapon(e.target.value)}>
            <option value="">{L('不限', 'Any')}</option>
            {WEAPONS.map((w) => <option key={w} value={w}>{weaponName(w, locale)}</option>)}
          </select>
        </label>
      ) : null}
      <label className="field"><span>{L('介绍（选填）', 'Description (optional)')}</span><textarea rows={3} value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></label>
    </ConfirmDialog>
  );
}
