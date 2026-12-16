'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from './i18n-provider';
import { FormError, useToasts } from './ui';
import { apiRequest } from '@/lib/client-api';
import { dayBucket, deepLinkHref, dotClass, isAttendanceNotice, LOCKED_CATEGORIES, type InboxItem, type InboxPage, type Preference } from '@/lib/comm-types';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { newKey } from '@/lib/uuid';

export function CommInbox({ first, preferences }: { first: InboxPage; preferences: Preference[] | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const toasts = useToasts();
  const [items, setItems] = useState<InboxItem[]>(first.items);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [prefs, setPrefs] = useState(preferences);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const unread = items.some((i) => i.readAt === null);
  const [attendance, setAttendance] = useState(false);
  const shown = attendance ? items.filter(isAttendanceNotice) : items;
  const catLabel = (c: string) => t(`comm.msg.cat.${c}` as DictKey);

  async function readAll() {
    setBusy(true);
    setError(null);
    const r = await apiRequest('POST', 'notifications/inbox/read-all', {}, { idempotencyKey: newKey() });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    const now = new Date().toISOString();
    setItems((list) => list.map((i) => ({ ...i, readAt: i.readAt ?? now })));
    router.refresh();
  }

  async function readOne(item: InboxItem) {
    if (item.readAt !== null) return;
    setError(null);
    const r = await apiRequest('POST', `notifications/inbox/${item.id}/read`, {}, { idempotencyKey: newKey() });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setItems((list) => list.map((i) => (i.id === item.id ? { ...i, readAt: new Date().toISOString() } : i)));
    router.refresh();
  }

  async function more() {
    if (!cursor) return;
    setBusy(true);
    const r = await apiRequest<InboxPage>('GET', `notifications/inbox?limit=30&cursor=${encodeURIComponent(cursor)}`);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setItems((list) => [...list, ...r.data.items]);
    setCursor(r.data.nextCursor);
  }

  async function change(category: string, field: 'pushEnabled' | 'smsEnabled', value: boolean) {
    if (!prefs || busy) return;
    const next = prefs.map((p) => (p.category === category ? { ...p, [field]: value } : p));
    const changed = next.find((p) => p.category === category)!;
    const before = prefs;
    setPrefs(next);
    setBusy(true);
    setError(null);
    const r = await apiRequest('PUT', 'notifications/preferences', { categories: [changed] }, { idempotencyKey: newKey() });
    setBusy(false);
    if (r.ok) toasts.push(t('comm.msg.prefsSaved'));
    else {
      setPrefs(before);
      setError(r.error);
    }
  }

  return (
    <>
      <div className="sh">
        <div>
          <h1>{t('comm.msg.title')}</h1>
          <p>{t('comm.msg.sub')}</p>
        </div>
        <button type="button" className="btn o sm" disabled={busy || !unread} onClick={() => void readAll()}>{t('comm.msg.readAll')}</button>
      </div>
      <FormError error={error} />
      <div className="res">
        <section className="sec" style={{ paddingTop: 8 }}>
          <div className="chips svc-gap">
            <button type="button" className={attendance ? undefined : 'on'} aria-pressed={!attendance} onClick={() => setAttendance(false)}>{t('p4.msg.all')}</button>
            <button type="button" className={attendance ? 'on' : undefined} aria-pressed={attendance} onClick={() => setAttendance(true)}>{t('p4.msg.attendance')}</button>
          </div>
          {attendance ? <p className="svc-note">{t('p4.msg.attendance.sub')}</p> : null}
          {shown.length === 0 ? <p className="meta svc-gap">{t(attendance ? 'p4.msg.attendance.empty' : 'comm.msg.empty')}</p> : null}
          {shown.map((item, index) => {
            const bucket = dayBucket(item.createdAt);
            const previous = shown[index - 1];
            const head = previous && bucket === dayBucket(previous.createdAt) ? null : bucket === 'today' ? t('comm.msg.today') : bucket === 'yesterday' ? t('comm.msg.yesterday') : bucket;
            return (
              <div key={item.id}>
                {head ? <p className="mday">{head}</p> : null}
                <button type="button" className={`al${item.readAt ? ' comm-read' : ''}`} onClick={() => void readOne(item)} title={item.readAt ? undefined : t('comm.msg.markRead')}>
                  <i className={`dot ${dotClass(item.category)}`} />
                  <div>
                    <b>{`${catLabel(item.category)} · ${item.title}`}</b>
                    <span>{item.body}</span>
                  </div>
                </button>
                {deepLinkHref(item.deepLink) ? (
                  <Link href={deepLinkHref(item.deepLink)!} className="lk2" onClick={() => void readOne(item)}>{t('p4.msg.openClass')}</Link>
                ) : null}
              </div>
            );
          })}
          {cursor ? (
            <button type="button" className="btn o sm svc-gap" disabled={busy} onClick={() => void more()}>{t('comm.msg.more')}</button>
          ) : null}
        </section>
        {prefs ? (
          <section className="sec" id="prefs">
            <h2>{t('comm.msg.prefs')}</h2>
            {prefs.map((p) => {
              const locked = LOCKED_CATEGORIES.includes(p.category);
              return (
                <div key={p.category} className="src">
                  {catLabel(p.category)}
                  <span className="svc-acts">
                    {locked ? (
                      t('comm.msg.locked')
                    ) : (
                      (['pushEnabled', 'smsEnabled'] as const).map((f) => (
                        <label key={f}>
                          <input type="checkbox" checked={p[f]} disabled={busy} onChange={(e) => void change(p.category, f, e.target.checked)} aria-label={`${catLabel(p.category)} ${t(f === 'pushEnabled' ? 'comm.msg.push' : 'comm.msg.sms')}`} />{' '}
                          {t(f === 'pushEnabled' ? 'comm.msg.push' : 'comm.msg.sms')}
                        </label>
                      ))
                    )}
                  </span>
                </div>
              );
            })}
          </section>
        ) : null}
      </div>
      {toasts.node}
    </>
  );
}
