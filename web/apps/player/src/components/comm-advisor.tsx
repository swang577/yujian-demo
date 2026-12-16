'use client';

import './svc.css';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from './i18n-provider';
import { FormError } from './ui';
import { apiRequest } from '@/lib/client-api';
import type { AdvisorMessage, Disclosure } from '@/lib/comm-types';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';

type Turn = { id: string; role: 'me' | 'ai'; content: string; citations?: AdvisorMessage['citations'] };

/** A question and its answer can carry the same timestamp; the question came first. */
export function inSpokenOrder<T extends { role: string; createdAt?: string }>(items: readonly T[]): T[] {
  const rank = (m: T) => (m.role === 'user' ? 0 : 1);
  return [...items].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || rank(a) - rank(b));
}

const QUESTIONS = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'] as const;

export function CommAdvisor({ signedIn, activeMemberId, disclosure }: { signedIn: boolean; activeMemberId: string | null; disclosure: Disclosure | null }) {
  const { t } = useI18n();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [guardian, setGuardian] = useState(false);
  const session = useRef<string | null>(null);
  const sessionKey = useRef(createActionKey());
  const messageKey = useRef<{ text: string; key: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const [restored, setRestored] = useState(false);
  const storeKey = `ayd_advisor:${activeMemberId ?? 'self'}`;

  // The conversation id is kept for this tab only, so a reload shows the history the backend holds.
  useEffect(() => {
    const id = signedIn ? window.sessionStorage.getItem(storeKey) : null;
    if (!id) return;
    let stale = false;
    void apiRequest<{ items: AdvisorMessage[] }>('GET', `ai-advisor/sessions/${encodeURIComponent(id)}/messages?limit=50`).then((r) => {
      if (stale || session.current) return;
      if (!r.ok) {
        if (r.error.code !== 'NETWORK') window.sessionStorage.removeItem(storeKey);
        return;
      }
      session.current = id;
      if (!Array.isArray(r.data.items) || r.data.items.length === 0) return;
      setTurns(inSpokenOrder(r.data.items).map((m) => ({ id: m.id, role: m.role === 'user' ? 'me' : 'ai', content: m.content, citations: m.citations })));
      setRestored(true);
    });
    return () => {
      stale = true;
    };
  }, [signedIn, storeKey]);

  function startOver() {
    window.sessionStorage.removeItem(storeKey);
    session.current = null;
    sessionKey.current.renew();
    messageKey.current = null;
    setTurns([]);
    setRestored(false);
    setGuardian(false);
    setError(null);
  }

  useEffect(() => {
    if (turns.length > 0) end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [turns.length]);

  async function ask(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    if (!signedIn) {
      window.location.assign('/login?next=%2Fadvisor');
      return;
    }
    setBusy(true);
    setError(null);
    if (!session.current) {
      const s = await apiRequest<{ id: string; mode: string }>('POST', 'ai-advisor/sessions', activeMemberId ? { activeMemberId } : {}, { idempotencyKey: sessionKey.current.get() });
      if (!s.ok) {
        setBusy(false);
        setError(s.error);
        return;
      }
      session.current = s.data.id;
      window.sessionStorage.setItem(storeKey, s.data.id);
      setGuardian(s.data.mode === 'guardian_minor');
    }
    if (messageKey.current?.text !== content) {
      const k = createActionKey();
      messageKey.current = { text: content, key: k.get() };
    }
    const r = await apiRequest<AdvisorMessage>('POST', `ai-advisor/sessions/${session.current}/messages`, { content }, { idempotencyKey: messageKey.current.key });
    setBusy(false);
    if (!r.ok) {
      // The question stays in the box so it can be sent again; no answer is made up.
      setDraft(content);
      setError(r.error);
      return;
    }
    messageKey.current = null;
    setDraft('');
    setTurns((list) => [...list, { id: `${r.data.id}:me`, role: 'me', content }, { id: r.data.id, role: 'ai', content: r.data.content, citations: r.data.citations }]);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void ask(draft);
  }

  return (
    <div className="wrap">
      <div className="chat">
        <div className="sh">
          <div>
            <h1>{t('comm.ai.title')}</h1>
            <p>{t('comm.ai.sub')}</p>
          </div>
        </div>
        {turns.length > 0 ? (
          <p className="svc-note">
            {restored ? <span>{t('p4.ai.restored')} · </span> : null}
            <button type="button" className="lk2" disabled={busy} onClick={startOver}>{t('p4.ai.new')}</button>
          </p>
        ) : null}
        <div className="msgs" aria-live="polite">
          <div className="bub ai">{t('comm.ai.greeting')}</div>
          {turns.map((turn) => (
            <div key={turn.id} className={`bub ${turn.role} comm-bub`}>
              {turn.content}
              {(turn.citations ?? []).map((c, i) => (
                <small key={i}>{`${t('comm.ai.source', { source: c.source })} · ${c.snippet}`}</small>
              ))}
            </div>
          ))}
          {busy ? <div className="bub ai">{t('comm.ai.thinking')}</div> : null}
          <div ref={end} />
        </div>
        {guardian ? <p className="tip">{t('comm.ai.guardian')}</p> : null}
        <div className="chips" style={{ marginBottom: 14 }}>
          {QUESTIONS.map((q) => (
            <button key={q} type="button" disabled={busy} onClick={() => void ask(t(`comm.ai.${q}` as DictKey))}>{t(`comm.ai.${q}` as DictKey)}</button>
          ))}
        </div>
        <FormError error={error} />
        {signedIn ? (
          <form className="ask" onSubmit={submit}>
            <input value={draft} maxLength={2000} aria-label={t('comm.ai.input')} placeholder={t('comm.ai.placeholder')} onChange={(e) => setDraft(e.target.value)} />
            <button type="submit" className="btn sm" disabled={busy || !draft.trim()}>{t('comm.ai.send')}</button>
          </form>
        ) : (
          <Link href="/login?next=%2Fadvisor" className="btn sm">{t('comm.ai.login')}</Link>
        )}
        <p className="svc-note">
          {disclosure ? [t('comm.ai.model', { model: disclosure.modelName }), disclosure.filingNumber ? t('comm.ai.filing', { filing: disclosure.filingNumber }) : null, disclosure.environmentLabel].filter(Boolean).join(' · ') : null}
          {disclosure ? ' · ' : null}
          {t('comm.ai.note')}
        </p>
      </div>
    </div>
  );
}
