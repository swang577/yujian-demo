'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { useI18n } from './i18n-provider';
import { Art } from './demo-icons';
import { Button, ConfirmDialog, Dialog, FormError, useToasts } from './ui';
import { apiRequest } from '@/lib/client-api';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { healthColor, sportColor, type LockerItem } from '@/lib/svc-types';
import { todayShanghai } from '@/lib/time';
import { newKey } from '@/lib/uuid';

type Form = { externalLabel: string; sportId: string; sizeLabel: string; sinceDate: string; usageHours: string; healthPercent: string; notes: string };

const blank = (): Form => ({ externalLabel: '', sportId: '', sizeLabel: '', sinceDate: todayShanghai(), usageHours: '0', healthPercent: '100', notes: '' });

export function lockerBody(form: Form, creating: boolean) {
  const shared = {
    sizeLabel: form.sizeLabel.trim(),
    sinceDate: form.sinceDate,
    usageHours: Number(form.usageHours),
    healthPercent: Number(form.healthPercent),
    notes: form.notes.trim(),
  };
  return creating ? { externalLabel: form.externalLabel.trim(), ...(form.sportId ? { sportId: form.sportId } : {}), ...shared } : shared;
}

export function lockerValid(form: Form, creating: boolean): boolean {
  const hours = Number(form.usageHours);
  const health = Number(form.healthPercent);
  return (
    (!creating || form.externalLabel.trim().length > 0) &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.sinceDate) &&
    form.usageHours !== '' && hours >= 0 && hours <= 999999.9 &&
    form.healthPercent !== '' && Number.isInteger(health) && health >= 0 && health <= 100
  );
}

export function SvcLocker({ memberId, items }: { memberId: string; items: LockerItem[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const toasts = useToasts();
  const [editing, setEditing] = useState<LockerItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<LockerItem | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const key = useRef(createActionKey());
  const nameOf = (i: LockerItem) => i.externalLabel ?? t('svc.locker.catalogItem');

  function open(item: LockerItem | 'new') {
    key.current.renew();
    setError(null);
    setForm(
      item === 'new'
        ? blank()
        : { externalLabel: nameOf(item), sportId: item.sportId ?? '', sizeLabel: item.sizeLabel ?? '', sinceDate: item.sinceDate, usageHours: String(item.usageHours), healthPercent: String(item.healthPercent), notes: item.notes ?? '' },
    );
    setEditing(item);
  }

  const set = (field: keyof Form) => (value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    key.current.renew();
    setError(null);
  };
  const creating = editing === 'new';

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!editing || busy || !lockerValid(form, creating)) return;
    setBusy(true);
    setError(null);
    const path = editing === 'new' ? `gear-locker/members/${memberId}/items` : `gear-locker/items/${editing.id}`;
    const r = await apiRequest(creating ? 'POST' : 'PATCH', path, lockerBody(form, creating), { idempotencyKey: key.current.get() });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setEditing(null);
    toasts.push(t('svc.locker.saved'));
    router.refresh();
  }

  async function remove() {
    if (!removing || busy) return;
    setBusy(true);
    const r = await apiRequest('DELETE', `gear-locker/items/${removing.id}`, undefined, { idempotencyKey: newKey() });
    setBusy(false);
    setRemoving(null);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    toasts.push(t('svc.locker.removed'));
    router.refresh();
  }

  return (
    <section className="sec" id="locker">
      <div className="svc-flex">
        <h2>
          {t('svc.locker.title')}
          <span className="svc-h2n">{t('svc.locker.count', { n: items.length })}</span>
        </h2>
        <span className="svc-acts">
          <button type="button" className="btn sm o" onClick={() => open('new')}>{t('svc.locker.add')}</button>
          <Link href="/soon/trade" className="btn sm o">{t('svc.locker.trade')}</Link>
        </span>
      </div>
      {editing === null ? <FormError error={error} /> : null}
      {items.length === 0 ? <p className="meta">{t('svc.locker.empty')}</p> : null}
      {items.map((i) => (
        <div key={i.id} className="gr">
          <div className="th" style={{ color: sportColor(i.sportId) }}>
            <Art name={i.sportId === 'fencing' ? 'mask' : i.sportId === 'badminton' ? 'badminton' : 'bag'} />
          </div>
          <div>
            <b>{nameOf(i)}</b>
            <span>
              {[i.sizeLabel, t('svc.locker.meta.since', { date: i.sinceDate.slice(0, 7) }), i.usageHours > 0 ? t('svc.locker.meta.hours', { n: i.usageHours }) : null, i.notes]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          <div className="x">
            <span>{t('svc.locker.healthLabel', { n: i.healthPercent })}</span>
            <div className="bar">
              <i style={{ width: `${i.healthPercent}%`, background: healthColor(i.healthPercent) }} />
            </div>
          </div>
          <div className="x">
            <button type="button" className="lk2" onClick={() => open(i)}>{t('svc.locker.edit')}</button>
            <button type="button" className="lk2" onClick={() => setRemoving(i)}>{t('svc.locker.remove')}</button>
          </div>
        </div>
      ))}
      <Dialog open={editing !== null} title={t(creating ? 'svc.locker.add' : 'svc.locker.edit')} onClose={() => setEditing(null)}>
        <form className="svc-form" onSubmit={save}>
          {creating ? (
            <>
              <label>
                {t('svc.locker.name')}
                <input required maxLength={120} value={form.externalLabel} onChange={(e) => set('externalLabel')(e.target.value)} />
              </label>
              <label>
                {t('svc.locker.sport')}
                <select value={form.sportId} onChange={(e) => set('sportId')(e.target.value)}>
                  <option value="">{t('svc.locker.anySport')}</option>
                  {(['fencing', 'badminton'] as const).map((s) => (
                    <option key={s} value={s}>{t(`nav.${s}` as DictKey)}</option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <p><b>{form.externalLabel}</b></p>
          )}
          <label>
            {t('svc.locker.size')}
            <input maxLength={40} value={form.sizeLabel} onChange={(e) => set('sizeLabel')(e.target.value)} />
          </label>
          <label>
            {t('svc.locker.since')}
            <input type="date" required max={todayShanghai()} value={form.sinceDate} onChange={(e) => set('sinceDate')(e.target.value)} />
          </label>
          <label>
            {t('svc.locker.hours')}
            <input type="number" required min={0} max={999999} step={0.1} value={form.usageHours} onChange={(e) => set('usageHours')(e.target.value)} />
          </label>
          <label>
            {t('svc.locker.health')}
            <input type="number" required min={0} max={100} step={1} value={form.healthPercent} onChange={(e) => set('healthPercent')(e.target.value)} />
          </label>
          <label>
            {t('svc.locker.notes')}
            <textarea rows={3} maxLength={2000} value={form.notes} onChange={(e) => set('notes')(e.target.value)} />
          </label>
          <FormError error={error} />
          <Button type="submit" busy={busy} disabled={!lockerValid(form, creating)}>{t('svc.locker.save')}</Button>
        </form>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        title={t('svc.locker.removeTitle')}
        consequence={t('svc.locker.removeBody', { name: removing ? nameOf(removing) : '' })}
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(null)}
      />
      {toasts.node}
    </section>
  );
}
