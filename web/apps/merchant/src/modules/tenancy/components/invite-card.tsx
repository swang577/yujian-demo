'use client';

import { useState } from 'react';
import { common, fmt, type Locale } from '@/lib/i18n';
import type { InviteResult } from '../lib/types';
import { tt } from '../messages';

/** Shows the one-time acceptance link. The backend never returns the id again and the invitee is not told it. */
export function InviteCard({ locale, result, origin }: { locale: Locale; result: InviteResult; origin: string }) {
  const t = tt(locale);
  const c = common(locale);
  const [copied, setCopied] = useState(false);
  const link = `${origin}/join/${result.id}`;
  const expires = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(result.expiresAt));
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="invite-card" role="status">
      <b>{t.inviteDone}</b>
      <p style={{ margin: '4px 0' }}>{fmt(t.inviteTo, { phone: result.phone, role: t.roles[result.role] })}</p>
      <p style={{ margin: '0 0 6px', color: 'var(--ink-soft)', fontSize: 13.5 }}>{fmt(t.inviteExpires, { date: expires })}</p>
      <div className="linkbox">
        <code aria-label={t.inviteLink}>{link}</code>
        <button type="button" className="btn" onClick={copy}>{copied ? c.copied : c.copy}</button>
      </div>
      <div className="notice notice-warn">{t.linkOnce}</div>
      {result.notified ? <div className="notice notice-info">{t.notified}</div> : null}
    </div>
  );
}
