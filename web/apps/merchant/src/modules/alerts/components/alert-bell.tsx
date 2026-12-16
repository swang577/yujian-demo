'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { common, type Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatInstant } from '@/lib/shanghai';
import { alertsApi, shouldRing, type AlertFeed } from '../lib/api';
import { createChime, type Chime } from '../lib/sound';

const MUTE_KEY = 'ayd_alert_mute';
export const POLL_MS = 20_000;

function readMute(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function AlertBell({ locale, api = alertsApi, chime, pollMs = POLL_MS }: { locale: Locale; api?: typeof alertsApi; chime?: Chime; pollMs?: number }) {
  const L = pick(locale);
  const [sound] = useState(() => chime ?? createChime());
  const [feed, setFeed] = useState<AlertFeed | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [fresh, setFresh] = useState(0);
  const prev = useRef<AlertFeed | null>(null);
  const mutedRef = useRef(false);

  const poll = useCallback(async () => {
    try {
      const next = await api.list();
      if (shouldRing(prev.current, next)) {
        setFresh((n) => n + 1);
        if (!mutedRef.current && !sound.play()) setBlocked(true);
      }
      prev.current = next;
      setFeed(next);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [api, sound]);

  useEffect(() => {
    mutedRef.current = readMute();
    setMuted(mutedRef.current);
    setBlocked(!sound.allowed());
    void poll();
    const timer = window.setInterval(() => void poll(), pollMs);
    // any click or key lets the browser play later chimes
    const unlock = () => void sound.unlock().then((ok) => ok && setBlocked(false));
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [poll, pollMs, sound]);

  // the tab title carries the count, so a silent or background tab still shows it
  const unread = feed?.unreadCount ?? 0;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = unread > 0 ? `(${unread}) ${base}` : base;
  }, [unread]);

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    try {
      window.localStorage.setItem(MUTE_KEY, next ? '1' : '0');
    } catch {
      /* private mode: the choice lasts until reload */
    }
  }

  async function markRead() {
    if (!feed) return;
    try {
      await api.read(feed.latestSeq);
      await poll();
    } catch (e) {
      setError(e);
    }
  }

  async function test() {
    const ok = await sound.unlock();
    setBlocked(!ok);
    if (ok) sound.play();
  }

  const KIND = { new: [L('新预约', 'New'), 'chip-ok'], changed: [L('改期', 'Changed'), 'chip-warn'], cancelled: [L('取消', 'Cancelled'), 'chip-danger'] } as const;

  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label={L(`预约提醒，${unread} 条未读`, `Booking alerts, ${unread} unread`)} onClick={() => { setOpen(true); setFresh(0); }}>
        {L('提醒', 'Alerts')}
        {unread > 0 ? <span className="badge num" aria-hidden>{unread > 99 ? '99+' : unread}</span> : null}
        {muted ? <small> {L('静音', 'muted')}</small> : null}
      </button>
      <span className="sr-only" role="status">{fresh > 0 ? L('有新的预约提醒', 'New booking alert') : ''}</span>
      {blocked && !muted ? (
        <button type="button" className="sound-off" onClick={() => void test()}>{L('点此开启提示音', 'Turn sound on')}</button>
      ) : null}
      <Dialog open={open} title={L('预约提醒', 'Booking alerts')} closeLabel={common(locale).close} onClose={() => setOpen(false)}>
        <div className="actions">
          <button type="button" className="btn btn-sm" aria-pressed={muted} onClick={toggleMute}>{muted ? L('取消静音', 'Unmute') : L('静音', 'Mute')}</button>
          <button type="button" className="btn btn-sm" onClick={() => void test()}>{L('试听提示音', 'Test sound')}</button>
          <button type="button" className="btn btn-sm btn-primary" disabled={unread === 0} onClick={() => void markRead()}>{L('全部标为已读', 'Mark all read')}</button>
        </div>
        {blocked && !muted ? <p className="notice notice-warn">{L('浏览器还没有允许本页发声，点“试听提示音”开启。', 'The browser has not allowed sound yet. Press "Test sound".')}</p> : null}
        {error ? <ErrorNotice error={error} locale={locale} onRetry={() => void poll()} /> : null}
        {!feed ? (
          error ? null : <p className="help-text">{common(locale).loading}…</p>
        ) : feed.items.length === 0 ? (
          <div className="empty"><b>{L('还没有预约提醒', 'No alerts yet')}</b>{L('客户自助预约、改期或取消时会出现在这里。', 'Self-service bookings, changes and cancellations appear here.')}</div>
        ) : (
          <ul className="lines alert-list">
            {feed.items.map((a) => (
              <li key={a.seq} className={a.read ? 'read' : undefined}>
                <span>
                  <span className={`chip ${KIND[a.kind][1]}`}>{KIND[a.kind][0]}</span> <b>{a.itemName}</b>
                  <small className="help">{a.locationName} · <span className="num">{formatInstant(a.startsAt, locale)}</span></small>
                </span>
                {a.refType === 'class_enrollment' ? (
                  <a className="btn btn-sm" href="/classes">{L('查看班课', 'Classes')}</a>
                ) : (
                  <a className="btn btn-sm" href={`/front-desk?type=${a.refType}&booking=${a.refId}`}>{L('办理', 'Open')}</a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
}
