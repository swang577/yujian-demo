'use client';

import './svc.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { useI18n } from './i18n-provider';
import { Button, Dialog, FormError, useToasts } from './ui';
import { apiRequest } from '@/lib/client-api';
import { authorLabel, type Comment } from '@/lib/comm-types';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { formatDateTime } from '@/lib/time';

const REASONS = ['spam', 'abuse', 'false', 'other'] as const;

export function CommComments({ postId, comments, total, viewerId }: { postId: string; comments: Comment[]; total: number; viewerId: string | null }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toasts = useToasts();
  const [body, setBody] = useState('');
  const [parent, setParent] = useState<Comment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [report, setReport] = useState<{ targetKind: 'post' | 'comment'; targetId: string } | null>(null);
  const [reason, setReason] = useState<(typeof REASONS)[number]>('spam');
  const [note, setNote] = useState('');
  const key = useRef(createActionKey());
  const reportKey = useRef(createActionKey());
  const path = `/community/posts/${postId}`;
  const label = (id: string) => authorLabel(id, viewerId, t('comm.me'), (short) => t('comm.user', { id: short }));

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    const r = await apiRequest<{ status: string }>(
      'POST',
      `community/posts/${postId}/comments`,
      { body: body.trim(), ...(parent ? { parentCommentId: parent.id } : {}) },
      { idempotencyKey: key.current.get() },
    );
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    key.current.renew();
    setBody('');
    setParent(null);
    if (r.data.status !== 'visible') toasts.push(t('comm.commentPending'));
    router.refresh();
  }

  function openReport(targetKind: 'post' | 'comment', targetId: string) {
    if (!viewerId) {
      window.location.assign(`/login?next=${encodeURIComponent(path)}`);
      return;
    }
    reportKey.current.renew();
    setError(null);
    setReport({ targetKind, targetId });
  }

  async function sendReport() {
    if (!report || busy) return;
    setBusy(true);
    setError(null);
    const r = await apiRequest(
      'POST',
      'community/reports',
      { ...report, reasonCode: reason, ...(note.trim() ? { note: note.trim() } : {}) },
      { idempotencyKey: reportKey.current.get() },
    );
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setReport(null);
    setNote('');
    toasts.push(t('comm.report.done'));
  }

  const row = (c: Comment, isReply: boolean) => (
    <div key={c.id} className={`rv${isReply ? ' comm-reply' : ''}`}>
      <div className="who">{`${label(c.authorAccountId)} · ${formatDateTime(c.createdAt, locale)}`}</div>
      <p className="comm-pre">{c.body}</p>
      <div className="svc-acts">
        {viewerId && !isReply ? (
          <button type="button" className="lk2" onClick={() => { setParent(c); key.current.renew(); }}>{t('comm.reply')}</button>
        ) : null}
        {c.authorAccountId !== viewerId ? (
          <button type="button" className="lk2" onClick={() => openReport('comment', c.id)}>{t('comm.report')}</button>
        ) : null}
      </div>
    </div>
  );

  return (
    <section className="sec">
      <div className="svc-flex">
        <h2>{t('comm.commentsTitle', { n: total })}</h2>
        <button type="button" className="lk2" onClick={() => openReport('post', postId)}>{t('comm.report')}</button>
      </div>
      {comments.length === 0 ? <p className="meta">{t('comm.noComments')}</p> : null}
      {comments.map((c) => (
        <div key={c.id}>
          {row(c, false)}
          {(c.replies ?? []).map((r) => row(r, true))}
        </div>
      ))}
      {viewerId ? (
        <form className="svc-form svc-gap" onSubmit={send}>
          {parent ? (
            <p className="svc-note">
              {t('comm.replyTo', { name: label(parent.authorAccountId) })}{' '}
              <button type="button" className="lk2" onClick={() => { setParent(null); key.current.renew(); }}>{t('comm.cancelReply')}</button>
            </p>
          ) : null}
          <label>
            {t('comm.commentLabel')}
            <textarea rows={3} maxLength={2000} value={body} onChange={(e) => { setBody(e.target.value); key.current.renew(); setError(null); }} />
          </label>
          {report ? null : <FormError error={error} />}
          <Button type="submit" busy={busy} disabled={!body.trim()}>{t('comm.commentSend')}</Button>
        </form>
      ) : (
        <Link href={`/login?next=${encodeURIComponent(path)}`} className="btn sm o svc-gap">{t('comm.commentLogin')}</Link>
      )}
      <Dialog
        open={report !== null}
        title={t('comm.report.title')}
        onClose={() => setReport(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setReport(null)} disabled={busy}>{t('common.cancel')}</Button>
            <Button onClick={() => void sendReport()} busy={busy}>{t('comm.report.send')}</Button>
          </>
        }
      >
        <div className="svc-form">
          <label>
            {t('comm.report.reason')}
            <select value={reason} onChange={(e) => { setReason(e.target.value as (typeof REASONS)[number]); reportKey.current.renew(); }}>
              {REASONS.map((r) => (
                <option key={r} value={r}>{t(`comm.report.${r}` as DictKey)}</option>
              ))}
            </select>
          </label>
          <label>
            {t('comm.report.note')}
            <textarea rows={3} maxLength={500} value={note} onChange={(e) => { setNote(e.target.value); reportKey.current.renew(); }} />
          </label>
          <FormError error={error} />
        </div>
      </Dialog>
      {toasts.node}
    </section>
  );
}
