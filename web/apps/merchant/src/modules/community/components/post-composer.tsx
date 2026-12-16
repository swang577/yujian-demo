'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorNotice } from '@/components/error-notice';
import type { Locale } from '@/lib/i18n';
import { pick, sportName } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { uploadImage } from '@/modules/business/lib/api';
import type { communityApi } from '../lib/api';

const TYPES: Array<[string, string, string]> = [
  ['experience', '经验', 'Experience'],
  ['guide', '攻略', 'Guide'],
  ['showoff', '晒单', 'Show-off'],
  ['question', '提问', 'Question'],
];

/** Publishes under the operator's own account; there is no venue identity in the community. */
export function PostComposer({
  locale,
  sports,
  api,
  onPosted,
  upload = uploadImage,
}: {
  locale: Locale;
  sports: string[];
  api: Pick<typeof communityApi, 'create' | 'remove'>;
  onPosted: () => void;
  upload?: typeof uploadImage;
}) {
  const L = pick(locale);
  const [type, setType] = useState('experience');
  const [sport, setSport] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const [held, setHeld] = useState<string | null>(null);
  const act = useAction();
  const up = useAction();
  const del = useAction();

  async function addImages(files: FileList | null) {
    for (const file of [...(files ?? [])].slice(0, 9 - images.length)) {
      const res = await up.run(`${file.name}|${file.size}`, () => upload(file, 'post'));
      if (!res) break;
      setImages((cur) => [...cur, res.value.assetId]);
    }
  }
  async function publish() {
    const post = { type, body: body.trim(), ...(sport ? { sportId: sport } : {}), ...(title.trim() ? { title: title.trim() } : {}), ...(images.length ? { assetIds: images } : {}) };
    const res = await act.run(JSON.stringify(post), (key) => api.create(post, key));
    if (!res) return;
    setConfirm(false);
    setTitle('');
    setBody('');
    setImages([]);
    const published = res.value.status === 'published';
    setHeld(published ? null : res.value.id);
    setNote(published ? L('已发布。', 'Published.') : L('已提交，等待平台审核后公开。', 'Submitted; visible after platform review.'));
    onPosted();
  }
  async function withdraw() {
    if (!held) return;
    if (await del.run(held, (key) => api.remove(held, key))) {
      setHeld(null);
      setNote(L('已撤回。', 'Withdrawn.'));
    }
  }

  return (
    <section className="panel">
      <h2>{L('发布动态', 'New post')}</h2>
      <p className="sub">{L('以你的个人账号公开发布。', 'Posted publicly under your own account.')}</p>
      <div className="field-row">
        <label className="field">
          <span>{L('类型', 'Type')}</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map(([v, zh, en]) => <option key={v} value={v}>{L(zh, en)}</option>)}</select>
        </label>
        <label className="field">
          <span>{L('项目（选填）', 'Sport (optional)')}</span>
          <select value={sport} onChange={(e) => setSport(e.target.value)}>
            <option value="">{L('不限', 'Any')}</option>
            {sports.map((s) => <option key={s} value={s}>{sportName(s, locale)}</option>)}
          </select>
        </label>
      </div>
      <label className="field"><span>{L('标题（选填）', 'Title (optional)')}</span><input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="field"><span>{L('正文', 'Text')}</span><textarea rows={3} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} /></label>
      <label className="field">
        <span>{L('图片（最多 9 张）', 'Images (up to 9)')}</span>
        <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic" disabled={images.length >= 9} onChange={(e) => { void addImages(e.target.files); e.target.value = ''; }} />
      </label>
      <p className="help-text" aria-live="polite">{up.busy ? L('正在上传…', 'Uploading…') : images.length ? `${L('已上传', 'Uploaded')} ${images.length}` : ''}</p>
      {images.length ? <button type="button" className="btn btn-sm" onClick={() => setImages([])}>{L('移除图片', 'Remove images')}</button> : null}
      {up.error ? <ErrorNotice error={up.error} locale={locale} /> : null}
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={!body.trim() || up.busy} onClick={() => { act.clear(); setConfirm(true); }}>{L('发布', 'Publish')}</button>
        {held ? <button type="button" className="btn" disabled={del.busy} onClick={() => void withdraw()}>{L('撤回待审帖子', 'Withdraw held post')}</button> : null}
      </div>
      <p className="help-text" aria-live="polite">{note}</p>
      {del.error ? <ErrorNotice error={del.error} locale={locale} /> : null}
      <ConfirmDialog locale={locale} open={confirm} title={L('公开发布？', 'Publish publicly?')} confirmLabel={L('确认发布', 'Publish')} busy={act.busy} error={act.error} onConfirm={() => void publish()} onClose={() => setConfirm(false)}>
        <p>{L('发布后所有用户可见，已公开的帖子不能在这里删除。', 'Everyone can see it, and a published post cannot be deleted from here.')}</p>
      </ConfirmDialog>
    </section>
  );
}
