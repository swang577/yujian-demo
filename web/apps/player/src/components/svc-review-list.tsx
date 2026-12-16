import type { Locale, Translate } from '@/lib/i18n';
import { formatDate } from '@/lib/time';
import type { Review } from '@/lib/svc-types';
import { AttachedImages } from './p4-images';
import { SvcReviewForm } from './svc-reviews';

const EDIT_WINDOW_MS = 7 * 86_400_000;

/** A hint for showing the button; the backend enforces the seven days. */
export function canEditReview(r: Pick<Review, 'authorAccountId' | 'publishedAt'>, viewerId: string | null, now: number = Date.now()): boolean {
  return Boolean(viewerId) && r.authorAccountId === viewerId && r.publishedAt !== null && now < Date.parse(r.publishedAt) + EDIT_WINDOW_MS;
}

type Props = {
  items: Review[];
  t: Translate;
  locale: Locale;
  viewerId?: string | null;
  target?: { type: 'coach' | 'venue_location' | 'gear_product'; id: string; sportId: string; path: string };
};

export function ReviewRows({ items, t, locale, viewerId = null, target }: Props) {
  if (items.length === 0) return <p className="meta">{t('svc.review.none')}</p>;
  return (
    <>
      {items.map((r) => (
        <div key={r.id} className="rv">
          <div className="who">
            {[r.verified ? t('svc.review.verified') : t('svc.review.user'), t('svc.review.stars', { n: r.rating }), r.context?.levelLabel, r.publishedAt ? formatDate(r.publishedAt, locale) : null]
              .filter(Boolean)
              .join(' · ')}
          </div>
          {r.title ? <p><b>{r.title}</b></p> : null}
          <p className="comm-pre">{r.body}</p>
          <AttachedImages ids={r.assetIds} mine={Boolean(viewerId) && r.authorAccountId === viewerId} />
          {target && canEditReview(r, viewerId) ? (
            <SvcReviewForm targetType={target.type} targetId={target.id} sportId={target.sportId} signedIn path={target.path} existing={r} />
          ) : null}
        </div>
      ))}
    </>
  );
}
