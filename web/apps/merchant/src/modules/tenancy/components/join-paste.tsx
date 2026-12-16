'use client';

import { useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { extractInvitationId } from '../lib/staff';
import { tt } from '../messages';
import { JoinAccept } from './join-accept';

/** Shown on the no-venue screen: paste an invitation link or id, then accept it. */
export function JoinPaste({ locale }: { locale: Locale }) {
  const t = tt(locale);
  const [text, setText] = useState('');
  const id = text.trim() ? extractInvitationId(text) : null;
  return (
    <div style={{ maxWidth: 420, margin: '18px auto 0', textAlign: 'left' }}>
      <b>{t.joinPaste}</b>
      <div className="field" style={{ marginTop: 8 }}>
        <label htmlFor="join-paste">{t.joinPasteLabel}</label>
        <input id="join-paste" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={text.trim() && !id ? true : undefined} autoComplete="off" />
        {text.trim() && !id ? <small className="err" role="alert">{t.joinPasteBad}</small> : null}
      </div>
      {id ? <JoinAccept locale={locale} invitationId={id} /> : null}
    </div>
  );
}
