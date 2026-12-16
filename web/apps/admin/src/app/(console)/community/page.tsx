import { ActionForm } from '@/components/action-form';
import { Attachments } from '@/components/attachments';
import { ModerationButtons } from '@/components/moderation-buttons';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { openSection } from '@/lib/section-gate';
import { attachedImages, type CommunityQueue, type SpotCheckQueue } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function CommunityPage() {
  const { locale, en, title, allowed, read } = await openSection('community');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const [queue, spot] = await Promise.all([
    read<CommunityQueue>('/v1/community/admin/moderation-queue'),
    read<SpotCheckQueue>('/v1/community/admin/spot-check-queue'),
  ]);
  // The spot-check read has no attachment list; these posts are published, so the public detail has one.
  const spotImages = new Map(
    await Promise.all(
      (spot.ok ? spot.data.items : []).map(async (item) => {
        const detail = await read<{ assetIds?: unknown }>(`/v1/community/posts/${encodeURIComponent(item.postId)}`);
        const ids = detail.ok ? detail.data?.assetIds : null;
        return [item.id, Array.isArray(ids) ? attachedImages(null, ids) : null] as const;
      }),
    ),
  );
  return (
    <>
      <PageHead title={title} sub={en ? 'Posts waiting for review, reports, spot checks and pins' : '待审帖子、举报、抽查与置顶'} />
      {!queue.ok ? (
        <div className="sec">
          <LoadError code={queue.code} locale={locale} retry="/community" />
        </div>
      ) : (
        <>
          <section className="sec" aria-labelledby="pending-h">
            <div className="sh">
              <h2 id="pending-h">
                {en ? 'Waiting for review' : '待审核帖子'} <span className="tag m num">{queue.data.posts.length}</span>
              </h2>
            </div>
            {queue.data.posts.length === 0 ? (
              <Empty title={en ? 'No posts waiting' : '没有待审核的帖子'} />
            ) : (
              <ul className="rows">
                {queue.data.posts.map((post) => {
                  const images = attachedImages(post.moderation);
                  return (
                  <li key={post.id}>
                    <div>
                      <span className="tag">{post.sportId}</span> <span className="tag">{post.type}</span>{' '}
                      {post.title ? <b>{post.title}</b> : null}
                      <p className="quote">{post.body}</p>
                      <Attachments images={images} locale={locale} />
                      <div className="sub">
                        <span className="num">{formatShanghai(post.createdAt)}</span> · <code>{post.id}</code>
                      </div>
                    </div>
                    <ModerationButtons kind="post" id={post.id} decisions={['approve', 'reject', 'remove']} locale={locale} images={images?.length ?? null} excerpt={post.title || post.body} />
                  </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section className="sec" aria-labelledby="reports-h">
            <div className="sh">
              <h2 id="reports-h">
                {en ? 'Open reports' : '待处理举报'} <span className="tag m num">{queue.data.reports.length}</span>
              </h2>
            </div>
            {queue.data.reports.length === 0 ? (
              <Empty title={en ? 'No open reports' : '没有待处理的举报'} />
            ) : (
              <ul className="rows">
                {queue.data.reports.map((report) => (
                  <li key={report.id}>
                    <div>
                      <span className="tag r">{report.reasonCode}</span> <span className="tag">{report.targetKind}</span>
                      {report.note ? <p className="quote">{report.note}</p> : null}
                      <div className="sub">
                        <span className="num">{formatShanghai(report.createdAt)}</span> · <code>{report.targetId}</code>
                      </div>
                    </div>
                    {report.targetKind === 'post' ? (
                      <ModerationButtons kind="post" id={report.targetId} decisions={['remove']} locale={locale} images={0} excerpt={report.note ?? ''} />
                    ) : (
                      <span className="sub">{en ? 'No admin action exists for this target' : '该类型暂无后台处理接口'}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <section className="sec" aria-labelledby="spot-h">
        <div className="sh">
          <h2 id="spot-h">{en ? 'Spot checks' : '抽查'}</h2>
          <p className="sub">{en ? 'Published automatically and sampled for a second look' : '自动发布后被抽中复核的帖子'}</p>
        </div>
        {!spot.ok ? (
          <LoadError code={spot.code} locale={locale} retry="/community" />
        ) : spot.data.items.length === 0 ? (
          <Empty title={en ? 'Nothing to spot-check' : '没有待抽查的帖子'} />
        ) : (
          <ul className="rows">
            {spot.data.items.map((item) => (
              <li key={item.id}>
                <div>
                  <span className="tag">{item.post?.sportId ?? '—'}</span>
                  <p className="quote">{item.post?.body ?? (en ? 'Post unavailable' : '帖子不可用')}</p>
                  {item.post ? <Attachments images={spotImages.get(item.id) ?? null} locale={locale} /> : null}
                  <div className="sub">
                    <span className="num">{formatShanghai(item.enqueuedAt)}</span> · <code>{item.postId}</code>
                  </div>
                </div>
                {item.post ? <ModerationButtons kind="post" id={item.postId} decisions={['approve', 'remove']} locale={locale} images={spotImages.get(item.id)?.length ?? null} excerpt={item.post.body} /> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="sec" aria-labelledby="pin-h">
        <div className="sh">
          <h2 id="pin-h">{en ? 'Pinned posts' : '帖子置顶'}</h2>
        </div>
        <details className="op">
          <summary>{en ? 'Pin a post' : '置顶帖子'}</summary>
          <ActionForm id="pin" locale={locale} />
        </details>
        <details className="op">
          <summary>{en ? 'Unpin a post' : '取消置顶'}</summary>
          <ActionForm id="unpin" locale={locale} />
        </details>
      </section>
    </>
  );
}
