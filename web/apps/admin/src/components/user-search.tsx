'use client';

import type { Locale } from '@aiyundong/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '@/lib/auth-client';
import { describeAdminError } from '@/lib/console-errors';
import { isSessionEnded, type Described } from '@/lib/error-messages';
import { formatShanghai } from '@/lib/format';
import type { AdminUser, UserList } from '@/lib/views';
import { goToLogin } from './confirm-dialog';

/** How long a revealed number stays on screen. It is held in component memory only. */
export const REVEAL_MS = 60_000;

export function UserSearch({ locale, canReveal }: { locale: Locale; canReveal: boolean }) {
  const en = locale === 'en';
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<Described | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [phones, setPhones] = useState<Record<string, string>>({});

  async function load(search: string, after?: string) {
    const result = await callApi<UserList>({ method: 'POST', path: '/api/users/search', body: { term: search, cursor: after ?? '' } });
    setBusy(false);
    if (!result.ok) {
      if (isSessionEnded(result.code)) return goToLogin(result.code);
      return setError(describeAdminError(result.code, locale));
    }
    setCursor(result.data.nextCursor);
    setUsers((current) => (after ? [...(current ?? []), ...result.data.users] : result.data.users));
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Initial load updates state only after the search request resolves.
    void load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function requestUsers(search: string, after?: string) {
    setBusy(true);
    setError(null);
    void load(search, after);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    setQuery(term.trim());
    setUsers(null);
    setCursor(null);
    requestUsers(term.trim());
  }

  return (
    <section className="sec">
      <form className="filters" onSubmit={search} role="search">
        <div className="field">
          <label htmlFor="term">{en ? 'Mobile number or user ID' : '手机号或用户编号'}</label>
          <input id="term" value={term} autoComplete="off" onChange={(e) => setTerm(e.target.value)} />
        </div>
        <button type="submit" className="btn sm" disabled={busy}>
          {en ? 'Search' : '查询'}
        </button>
      </form>
      <div aria-live="polite">
        {error ? (
          <div className="notice notice-err" role="alert">
            <b>{error.message}</b>
            {error.hint}
          </div>
        ) : null}
      </div>
      {users === null ? (
        busy ? <p className="empty">{en ? 'Loading…' : '加载中…'}</p> : null
      ) : users.length === 0 ? (
        <div className="empty">
          <b>{en ? 'No matching user' : '没有匹配的用户'}</b>
          {query ? (en ? 'Check the number or ID.' : '请核对手机号或编号。') : null}
        </div>
      ) : (
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>{en ? 'User' : '用户'}</th>
                <th>{en ? 'Mobile' : '手机号'}</th>
                <th>{en ? 'Registered (Shanghai)' : '注册时间（上海）'}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <b>{user.displayName ?? (en ? 'No name' : '未设置昵称')}</b>
                    <div className="sub">
                      <code>{user.id}</code>
                    </div>
                  </td>
                  <td>
                    <span className="num">{phones[user.id] ?? user.phoneMasked ?? '—'}</span>{' '}
                    {canReveal && !phones[user.id] && user.phoneMasked ? (
                      <button type="button" className="linkbtn" onClick={() => setAsking(user.id)} aria-label={`${en ? 'Reveal number of' : '查看手机号'} ${user.displayName ?? user.id}`}>
                        {en ? 'Reveal' : '查看'}
                      </button>
                    ) : null}
                  </td>
                  <td className="num">{formatShanghai(user.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {cursor ? (
        <p className="more">
          <button type="button" className="btn o sm" disabled={busy} onClick={() => requestUsers(query, cursor)}>
            {en ? 'Load more' : '加载更多'}
          </button>
        </p>
      ) : null}
      {asking ? (
        <RevealDialog
          userId={asking}
          locale={locale}
          onClose={() => setAsking(null)}
          onRevealed={(phone) => {
            const id = asking;
            setAsking(null);
            setPhones((current) => ({ ...current, [id]: phone }));
            window.setTimeout(() => setPhones(({ [id]: _gone, ...rest }) => rest), REVEAL_MS);
          }}
        />
      ) : null}
    </section>
  );
}

function RevealDialog({ userId, locale, onClose, onRevealed }: { userId: string; locale: Locale; onClose: () => void; onRevealed: (phone: string) => void }) {
  const en = locale === 'en';
  const ref = useRef<HTMLDialogElement>(null);
  const key = useRef('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Described | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    if (ref.current?.showModal) ref.current.showModal();
    else ref.current?.setAttribute('open', '');
    return () => opener?.focus();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const justification = reason.trim();
    if (justification.length < 10) {
      return setError({ message: en ? 'Give a reason of at least 10 characters.' : '事由至少 10 个字。', hint: '' });
    }
    key.current ||= crypto.randomUUID();
    setBusy(true);
    const result = await callApi<{ phone: string }>(
      { method: 'POST', path: `/api/bff/admin/users/${encodeURIComponent(userId)}/reveal`, body: { field: 'phone', justification } },
      key.current,
    );
    if (result.ok) return onRevealed(result.data.phone);
    if (isSessionEnded(result.code)) return goToLogin(result.code);
    setError(describeAdminError(result.code, locale));
    setBusy(false);
  }

  return (
    <dialog
      ref={ref}
      className="dialog confirm"
      aria-labelledby="reveal-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="reveal-title">{en ? 'Reveal phone number' : '查看完整手机号'}</h2>
      <p>{en ? 'Your name, this user and the reason are written to the audit log. The number hides again after 60 seconds.' : '你的账号、该用户和事由会写入审计记录。号码 60 秒后自动隐藏。'}</p>
      <form className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="reason">{en ? 'Reason' : '查看事由'}</label>
          <textarea id="reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </div>
        <div aria-live="assertive">
          {error ? (
            <div className="notice notice-err" role="alert">
              <b>{error.message}</b>
              {error.hint}
            </div>
          ) : null}
        </div>
        <div className="actions">
          <button type="button" className="btn o sm" onClick={onClose} disabled={busy}>
            {en ? 'Cancel' : '取消'}
          </button>
          <button type="submit" className="btn sm" disabled={busy}>
            {en ? 'Reveal and record' : '确认查看并记录'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
