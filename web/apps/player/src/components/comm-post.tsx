'use client';

import './svc.css';
import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from './i18n-provider';
import { FormError } from './ui';
import { AttachedImages } from './p4-images';
import { apiRequest } from '@/lib/client-api';
import { authorLabel, linkHref, type Post } from '@/lib/comm-types';
import type { DictKey } from '@/lib/i18n';
import type { ApiError } from '@/lib/errors';
import { sportColor } from '@/lib/svc-types';
import { formatDate } from '@/lib/time';
import { newKey } from '@/lib/uuid';

/** The demo's post card. `detail` shows the whole text and drops the "open" link. */
export function CommPost({ post, viewerId, detail }: { post: Post; viewerId: string | null; detail?: boolean }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState({ liked: post.liked, likeCount: post.likeCount, saved: post.saved, saveCount: post.saveCount });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const href = `/community/posts/${post.id}`;
  const name = authorLabel(post.authorAccountId, viewerId, t('comm.me'), (id) => t('comm.user', { id }));
  const sport = post.sportId === 'fencing' || post.sportId === 'badminton' ? t(`nav.${post.sportId}` as DictKey) : null;

  async function toggle(action: 'like' | 'save') {
    if (!viewerId) {
      window.location.assign(`/login?next=${encodeURIComponent(href)}`);
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await apiRequest<{ liked?: boolean; likeCount?: number; saved?: boolean; saveCount?: number }>('POST', `community/posts/${post.id}/${action}`, {}, { idempotencyKey: newKey() });
    setBusy(false);
    if (r.ok) setState((s) => ({ ...s, ...r.data }));
    else setError(r.error);
  }

  return (
    <article className="post">
      <div className="ph">
        <span className="av" aria-hidden="true" style={{ background: sportColor(post.sportId) }}>{post.authorAccountId === viewerId ? name.slice(0, 1) : post.authorAccountId.slice(0, 1).toUpperCase()}</span>
        <div>
          <b>{name}</b>
          <span>{formatDate(post.publishedAt ?? post.createdAt, locale)}</span>
        </div>
        <span className="tag" style={{ marginLeft: 'auto', background: 'var(--tile)' }}>
          {[sport, t(`comm.type.${post.type}` as DictKey)].filter(Boolean).join(' · ')}
        </span>
      </div>
      {post.title ? (
        detail ? <h1 className="comm-title">{post.title}</h1> : <Link href={href} className="comm-title"><b>{post.title}</b></Link>
      ) : null}
      <p className="comm-pre">{detail || post.body.length <= 160 ? post.body : `${post.body.slice(0, 160)}…`}</p>
      <AttachedImages ids={post.assetIds} mine={post.authorAccountId === viewerId} />
      {post.links.map((link) => {
        const title = (locale === 'en' ? link.titleEn : link.titleZh) ?? link.titleZh ?? link.titleEn;
        if (!title) return null;
        const to = linkHref(link);
        const inner = <span><b>{title}</b></span>;
        return to ? (
          <Link key={`${link.type}:${link.id}`} href={to} className="lk">{inner}</Link>
        ) : (
          <div key={`${link.type}:${link.id}`} className="lk">{inner}</div>
        );
      })}
      <div className="pm">
        {post.pinned ? <span className="tag a">{t('comm.pinned')}</span> : null}
        <button type="button" className={`comm-act${state.liked ? ' on' : ''}`} aria-pressed={state.liked} disabled={busy} onClick={() => void toggle('like')}>
          {t('comm.like', { n: state.likeCount })}
        </button>
        {detail ? <span>{t('comm.comments', { n: post.commentCount })}</span> : <Link href={href}>{t('comm.comments', { n: post.commentCount })}</Link>}
        <button type="button" className={`comm-act${state.saved ? ' on' : ''}`} aria-pressed={state.saved} disabled={busy} onClick={() => void toggle('save')}>
          {t(state.saved ? 'comm.saved' : 'comm.save', { n: state.saveCount })}
        </button>
      </div>
      <FormError error={error} />
    </article>
  );
}
