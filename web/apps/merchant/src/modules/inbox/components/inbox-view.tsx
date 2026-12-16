'use client';

import { useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import { bff } from '@/lib/bff-client';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatInstant } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';

type Item = { id: string; category: string; title: string; body: string; readAt: string | null; createdAt: string };
type Pref = { category: string; pushEnabled: boolean; smsEnabled: boolean };

export const inboxApi = {
  list: (cursor?: string) => bff<{ items: Item[]; nextCursor: string | null }>('GET', `notifications/inbox?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  read: (id: string, key: string) => bff<unknown>('POST', `notifications/inbox/${id}/read`, { body: {}, idempotencyKey: key }),
  readAll: (key: string) => bff<{ updated: number }>('POST', 'notifications/inbox/read-all', { body: {}, idempotencyKey: key }),
  prefs: () => bff<{ categories: Pref[] }>('GET', 'notifications/preferences'),
  savePrefs: (categories: Pref[], key: string) => bff<{ categories: Pref[] }>('PUT', 'notifications/preferences', { body: { categories }, idempotencyKey: key }),
};

const NAMES: Record<string, [string, string]> = {
  critical: ['紧急通知', 'Critical'],
  security: ['账号安全', 'Security'],
  payment: ['支付', 'Payments'],
  booking: ['订场', 'Bookings'],
  class: ['课程', 'Classes'],
  attendance: ['出勤', 'Attendance'],
  gear: ['装备', 'Gear'],
  community: ['社区', 'Community'],
  marketing: ['营销', 'Marketing'],
};

export function InboxView({ locale, api = inboxApi }: { locale: Locale; api?: typeof inboxApi }) {
  const L = pick(locale);
  const list = useLoad('inbox', () => api.list());
  const prefs = useLoad('prefs', api.prefs);
  const [edits, setDraft] = useState<Pref[] | null>(null);
  const [saved, setSaved] = useState(false);
  const readAct = useAction();
  const saveAct = useAction();
  const more = useAction();
  const name = (c: string) => (NAMES[c] ? L(NAMES[c]![0], NAMES[c]![1]) : c);

  const draft = edits ?? prefs.data?.categories ?? null;

  async function read(id: string) {
    if (await readAct.run(id, (key) => api.read(id, key))) list.reload();
  }
  async function readAll() {
    if (await readAct.run('all', (key) => api.readAll(key))) list.reload();
  }
  async function loadMore() {
    const cursor = list.data?.nextCursor;
    if (!cursor) return;
    const res = await more.run(cursor, () => api.list(cursor));
    if (res) list.setData({ items: [...list.data!.items, ...res.value.items], nextCursor: res.value.nextCursor });
  }
  async function save() {
    if (!draft) return;
    setSaved(false);
    if (await saveAct.run(JSON.stringify(draft), (key) => api.savePrefs(draft, key))) {
      setSaved(true);
      setDraft(null);
      prefs.reload();
    }
  }
  const toggle = (category: string, field: 'pushEnabled' | 'smsEnabled', value: boolean) => {
    setSaved(false);
    setDraft((cur) => (cur ?? draft)?.map((p) => (p.category === category ? { ...p, [field]: value } : p)) ?? null);
  };
  const items = list.data?.items ?? [];

  return (
    <>
      <section className="panel">
        <div className="actions spread">
          <h2>{L('消息', 'Messages')}</h2>
          <button type="button" className="btn btn-sm" disabled={readAct.busy || !items.some((i) => !i.readAt)} onClick={() => void readAll()}>{L('全部标为已读', 'Mark all read')}</button>
        </div>
        <LoadState locale={locale} loading={list.loading} error={list.error} onRetry={list.reload} has={!!list.data} />
        {list.data && items.length === 0 ? <div className="empty"><b>{L('还没有消息', 'No messages yet')}</b></div> : null}
        {items.map((i) => (
          <article key={i.id} className={`post${i.readAt ? '' : ' unread'}`}>
            <h3>{i.title}</h3>
            <small className="help">{name(i.category)} · {formatInstant(i.createdAt, locale)}</small>
            <p className="prose">{i.body}</p>
            {i.readAt ? null : <button type="button" className="btn btn-sm" aria-label={`${L('标为已读', 'Mark read')}: ${i.title}`} disabled={readAct.busy} onClick={() => void read(i.id)}>{L('标为已读', 'Mark read')}</button>}
          </article>
        ))}
        {list.data?.nextCursor ? <button type="button" className="btn" disabled={more.busy} onClick={() => void loadMore()}>{L('加载更多', 'Load more')}</button> : null}
        {readAct.error ? <ErrorNotice error={readAct.error} locale={locale} /> : null}
        {more.error ? <ErrorNotice error={more.error} locale={locale} /> : null}
      </section>
      <section className="panel">
        <h2>{L('通知设置', 'Notification settings')}</h2>
        <p className="sub">{L('设置属于你的账号。推送到手机需要安装移动端。', 'These belong to your account. Push needs the mobile app.')}</p>
        <LoadState locale={locale} loading={prefs.loading} error={prefs.error} onRetry={prefs.reload} has={!!prefs.data} />
        {draft ? (
          <>
            <div className="sheet table-scroll">
              <table>
                <thead><tr><th>{L('类别', 'Category')}</th><th>{L('推送', 'Push')}</th><th>{L('短信', 'SMS')}</th></tr></thead>
                <tbody>
                  {draft.map((p) => (
                    <tr key={p.category}>
                      <th scope="row">{name(p.category)}</th>
                      <td><label className="check"><input type="checkbox" aria-label={`${name(p.category)} ${L('推送', 'push')}`} checked={p.pushEnabled} onChange={(e) => toggle(p.category, 'pushEnabled', e.target.checked)} /></label></td>
                      <td><label className="check"><input type="checkbox" aria-label={`${name(p.category)} ${L('短信', 'SMS')}`} checked={p.smsEnabled} onChange={(e) => toggle(p.category, 'smsEnabled', e.target.checked)} /></label></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="actions" style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-primary" disabled={saveAct.busy} onClick={() => void save()}>{common(locale).save}</button>
              <span aria-live="polite">{saved ? L('已保存', 'Saved') : ''}</span>
            </div>
            {saveAct.error ? <ErrorNotice error={saveAct.error} locale={locale} /> : null}
          </>
        ) : null}
      </section>
    </>
  );
}
