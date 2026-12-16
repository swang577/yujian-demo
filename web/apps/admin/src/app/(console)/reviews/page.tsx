import { Attachments } from '@/components/attachments';
import { ModerationButtons } from '@/components/moderation-buttons';
import { Empty, LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { openSection } from '@/lib/section-gate';
import { attachedImages, type ReviewQueue } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function ReviewsPage() {
  const { locale, en, title, allowed, read } = await openSection('reviews');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const queue = await read<ReviewQueue>('/v1/reviews/admin/moderation-queue');
  return (
    <>
      <PageHead title={title} sub={en ? 'Reviews held for a moderator' : '等待审核的评价'} />
      <section className="sec">
        {!queue.ok ? (
          <LoadError code={queue.code} locale={locale} retry="/reviews" />
        ) : queue.data.reviews.length === 0 ? (
          <Empty title={en ? 'No reviews waiting' : '没有待审核的评价'} />
        ) : (
          <ul className="rows">
            {queue.data.reviews.map((review) => {
              const id = String(review.id ?? '');
              const text = [review.title, review.body, review.text].filter((v) => typeof v === 'string').join(' · ');
              const images = attachedImages(review.moderation, review.assetIds);
              return (
                <li key={id}>
                  <div>
                    {typeof review.rating === 'number' ? <span className="tag a num">{review.rating} ★</span> : null}
                    <p className="quote">{text}</p>
                    <Attachments images={images} locale={locale} />
                    <div className="sub">
                      {typeof review.createdAt === 'string' ? <span className="num">{formatShanghai(review.createdAt)} · </span> : null}
                      <code>{id}</code>
                    </div>
                    <details>
                      <summary>{en ? 'All fields' : '全部字段'}</summary>
                      <pre className="json">{JSON.stringify(review, null, 2)}</pre>
                    </details>
                  </div>
                  <ModerationButtons kind="review" id={id} decisions={['approve', 'reject', 'remove']} locale={locale} images={images?.length ?? null} excerpt={text} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
