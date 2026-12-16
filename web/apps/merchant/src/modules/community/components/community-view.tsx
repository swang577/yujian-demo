'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Dialog } from '@/components/dialog';
import { ErrorNotice } from '@/components/error-notice';
import { common, type Locale } from '@/lib/i18n';
import { pick, shortId, sportName } from '@/lib/labels';
import { formatInstant } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { communityApi, type Post, type PostDetail } from '../lib/api';
import { PostComposer } from './post-composer';

type Report = { targetKind: 'post' | 'comment'; targetId: string; excerpt: string };
const REASONS = [
  ['spam', '广告或刷屏', 'Spam'],
  ['abuse', '辱骂或骚扰', 'Abuse'],
  ['unsafe', '危险或违法内容', 'Unsafe or illegal'],
  ['other', '其他', 'Other'],
] as const;

export function CommunityView({ locale, posts, sports = [], api = communityApi }: { locale: Locale; posts: Post[]; sports?: string[]; api?: typeof communityApi }) {
  const router = useRouter();
  const react = useAction();
  const L = pick(locale);
  const c = common(locale);
  const [open, setOpen] = useState<Post | null>(null);
  const [detail, setDetail] = useState<PostDetail | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [text, setText] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [reason, setReason] = useState<string>('spam');
  const [note, setNote] = useState('');
  const [reported, setReported] = useState(false);
  const commentAct = useAction();
  const reportAct = useAction();

  async function toggle(kind: 'like' | 'save', id: string) {
    if (await react.run(`${kind}|${id}`, (key) => api[kind](id, key))) router.refresh();
  }
  function load(id: string) {
    setLoadError(null);
    api.post(id).then(setDetail).catch(setLoadError);
  }
  function show(post: Post) {
    setOpen(post);
    setDetail(null);
    setText('');
    commentAct.clear();
    load(post.id);
  }
  async function send() {
    if (!open || !text.trim()) return;
    const res = await commentAct.run(`${open.id}|${text.trim()}`, (key) => api.comment(open.id, text.trim(), key));
    if (res) {
      setText('');
      load(open.id);
    }
  }
  async function sendReport() {
    if (!report) return;
    const body = { targetKind: report.targetKind, targetId: report.targetId, reasonCode: reason, ...(note.trim() ? { note: note.trim() } : {}) };
    const res = await reportAct.run(JSON.stringify(body), (key) => api.report(body, key));
    if (res) {
      setReport(null);
      setReported(true);
    }
  }
  function startReport(r: Report) {
    reportAct.clear();
    setNote('');
    setReason('spam');
    setReported(false);
    setReport(r);
  }
  const author = (id: string) => `${L('会员', 'Member')} · ${shortId(id)}`;
  const title = (p: Post) => p.title || p.body.slice(0, 30);

  return (
    <>
      <div aria-live="polite">{reported ? <div className="notice notice-ok">{L('已举报，平台审核员会处理。', 'Reported. A platform moderator will review it.')}</div> : null}</div>
      <PostComposer locale={locale} sports={sports} api={api} onPosted={() => router.refresh()} />
      {react.error ? <ErrorNotice error={react.error} locale={locale} /> : null}
      <section className="panel">
        {posts.length === 0 ? (
          <div className="empty"><b>{L('社区还没有帖子', 'No posts yet')}</b></div>
        ) : (
          posts.map((p) => (
            <article key={p.id} className="post">
              <h3>{title(p)} {p.pinned ? <span className="chip chip-warn">{L('置顶', 'Pinned')}</span> : null}</h3>
              <small className="help">{author(p.authorAccountId)} · {p.sportId ? `${sportName(p.sportId, locale)} · ` : ''}{formatInstant(p.publishedAt ?? p.createdAt, locale)}</small>
              <p className="prose">{p.body.length > 160 ? `${p.body.slice(0, 160)}…` : p.body}</p>
              {p.assetIds?.length ? (
                <div className="thumbs">
                  {p.assetIds.map((id, i) => <img key={id} src={`/api/media/${id}`} alt={`${title(p)} ${L('图', 'image')} ${i + 1}`} loading="lazy" />)}
                </div>
              ) : null}
              <div className="actions">
                <button type="button" className="btn btn-sm" aria-pressed={!!p.liked} disabled={react.busy} onClick={() => void toggle('like', p.id)}>{p.liked ? L('已赞', 'Liked') : L('赞', 'Like')} {p.likeCount}</button>
                <button type="button" className="btn btn-sm" aria-pressed={!!p.saved} disabled={react.busy} onClick={() => void toggle('save', p.id)}>{p.saved ? L('已收藏', 'Saved') : L('收藏', 'Save')}</button>
                <button type="button" className="btn btn-sm" aria-label={`${L('查看和回复', 'View and reply')}: ${title(p)}`} onClick={() => show(p)}>{L('查看和回复', 'View and reply')}（{p.commentCount}）</button>
                <button type="button" className="btn btn-sm btn-quiet" aria-label={`${L('举报', 'Report')}: ${title(p)}`} onClick={() => startReport({ targetKind: 'post', targetId: p.id, excerpt: title(p) })}>{L('举报', 'Report')}</button>
              </div>
            </article>
          ))
        )}
      </section>

      <Dialog open={open !== null && report === null} size="lg" title={open ? title(open) : ''} closeLabel={c.close} onClose={() => setOpen(null)}>
        {loadError ? (
          <ErrorNotice error={loadError} locale={locale} onRetry={() => open && load(open.id)} />
        ) : !detail ? (
          <p className="help-text">{c.loading}…</p>
        ) : (
          <>
            <p className="prose">{detail.body}</p>
            <div className="step">{L('评论', 'Comments')}</div>
            {detail.comments.length === 0 ? <p className="help-text">{L('还没有评论', 'No comments yet')}</p> : null}
            {detail.comments.map((m) => (
              <div key={m.id} className="post">
                <small className="help">{author(m.authorAccountId)} · {formatInstant(m.createdAt, locale)}</small>
                <p className="prose">{m.body}</p>
                <button type="button" className="btn btn-sm btn-quiet" onClick={() => startReport({ targetKind: 'comment', targetId: m.id, excerpt: m.body.slice(0, 60) })}>{L('举报', 'Report')}</button>
              </div>
            ))}
            <label className="field">
              <span>{L('用当前登录账号回复（公开可见）', 'Reply as your signed-in account (public)')}</span>
              <textarea rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primary" disabled={!text.trim() || commentAct.busy} onClick={() => void send()}>{L('发表回复', 'Post reply')}</button>
            {commentAct.error ? <ErrorNotice error={commentAct.error} locale={locale} /> : null}
          </>
        )}
      </Dialog>

      <ConfirmDialog locale={locale} open={report !== null} title={L('举报给平台审核', 'Report to the platform')} confirmLabel={L('提交举报', 'Send report')} busy={reportAct.busy} error={reportAct.error} onConfirm={() => void sendReport()} onClose={() => setReport(null)}>
        <p className="help-text">{report?.excerpt}</p>
        <label className="field"><span>{L('原因', 'Reason')}</span><select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([v, zh, en]) => <option key={v} value={v}>{L(zh, en)}</option>)}</select></label>
        <label className="field"><span>{L('补充说明（选填）', 'Note (optional)')}</span><textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </ConfirmDialog>
    </>
  );
}
