import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PackageCard, sportName, weaponLabel } from '@/components/svc-cards';
import { ServerError } from '@/components/server-error';
import { ReviewRows } from '@/components/svc-review-list';
import { SvcReviewForm } from '@/components/svc-reviews';
import { LessonBooking } from '@/components/p4-lesson-booking';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { loadPackages, loadViewer, openGet } from '@/lib/svc-data';
import { addDays, coachName, coachTitle, listUnder, sportColor, yuan, type Coach, type Review, type ReviewSummary, type Slot } from '@/lib/svc-types';
import { SportAvatar } from '@/components/sport-avatar';
import { todayShanghai } from '@/lib/time';
import { isUuid } from '@/lib/uuid';
import '@/components/svc.css';

export const generateMetadata = pageTitle('svc.coaches');

type Props = { params: Promise<{ coachId: string }>; searchParams: Promise<{ type?: string; similar?: string }> };

export default async function CoachPage({ params, searchParams }: Props) {
  const { coachId } = await params;
  const query = await searchParams;
  const similar = query.similar === '1';
  if (!isUuid(coachId)) notFound();
  const { t, locale } = await getI18n();
  const path = `/services/coaches/${coachId}`;
  const viewer = await loadViewer(path);
  const coachRead = await serverGet<Coach>(`coaching/coaches/${coachId}`, undefined, { auth: false });
  if (!coachRead.ok) {
    if (coachRead.status === 404) notFound();
    return <div className="wrap"><ServerError error={coachRead.error} /></div>;
  }
  const coach = coachRead.data;
  const today = todayShanghai();
  const [slots, reviews, summary, packages] = await Promise.all([
    serverGet(`coaching/coaches/${coachId}/slots?from=${today}&to=${addDays(today, 6)}`, listUnder<'slots', Slot>('slots'), { auth: false }),
    openGet(`reviews/targets/coach/${coachId}?sort=recent&limit=10${similar && viewer.signedIn ? '&similarToMe=true' : ''}`, listUnder<'items', Review>('items')),
    serverGet<ReviewSummary>(`reviews/targets/coach/${coachId}/summary`, undefined, { auth: false }),
    loadPackages(),
  ]);
  const name = coachName(coach);
  const sport = (locale === 'en' ? coach.sport.nameEn : coach.sport.nameZh) ?? sportName(t, coach.sportId);
  const sportPackages = packages.items.filter((p) => p.sportId === coach.sportId);

  return (
    <div className="wrap page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href={`/services?sport=${coach.sportId}`}>{t('svc.title')}</Link> / {t('svc.coaches')}
      </div>
      <div className="dhd" style={{ backgroundColor: sportColor(coach.sportId) }}>
        <SportAvatar name={name} sport={coach.sportId} coach />
        <div>
          <h2 role="heading" aria-level={1}>{name}</h2>
          <p>{[sport, weaponLabel(t, coach.weapons ?? []), coachTitle(coach), t('svc.years', { n: coach.yearsExperience }), coach.districtLabel].filter(Boolean).join(' · ')}</p>
          {typeof coach.ratingDisplay === 'number' ? <span className="pill">{t('svc.rating', { n: coach.ratingDisplay })}</span> : null}
        </div>
      </div>
      <div className="res">
        <div>
          <section className="sec">
            <h2>{t('svc.coach.intro')}</h2>
            <p className="comm-pre">{coach.bio || t('svc.coach.noBio')}</p>
          </section>
          <section className="sec">
            <h2>{t('svc.coach.slots')}</h2>
            {slots.ok ? (
              <LessonBooking
                coachId={coachId}
                multiples={coach.allowedSlotMultiples ?? [1]}
                slots={slots.data.slots}
                today={today}
                viewer={viewer}
                path={path}
                initialType={query.type === 'trial' ? 'trial' : 'private'}
              />
            ) : slots.status === 404 ? (
              <p className="meta">{t('svc.coach.noSlots')}</p>
            ) : (
              <ServerError error={slots.error} />
            )}
          </section>
          <section className="sec">
            <div className="svc-flex">
              <h2>{t('svc.coach.reviews')}</h2>
              <SvcReviewForm targetType="coach" targetId={coachId} sportId={coach.sportId} signedIn={viewer.signedIn} path={path} />
            </div>
            {summary.ok && summary.data.count > 0 ? <p className="meta">{t('svc.review.summary', { avg: summary.data.averageRating ?? 0, n: summary.data.count })}</p> : null}
            {viewer.signedIn ? (
              <p>
                <Link href={similar ? path : `${path}?similar=1`} className="lk2">{t(similar ? 'p4.review.all' : 'p4.review.similar')}</Link>
              </p>
            ) : null}
            {reviews.ok ? (
              similar && reviews.data.items.length === 0 ? <p className="meta">{t('p4.review.similar.none')}</p> : <ReviewRows items={reviews.data.items} t={t} locale={locale} viewerId={viewer.accountId} target={{ type: 'coach', id: coachId, sportId: coach.sportId, path }} />
            ) : (
              <ServerError error={reviews.error} />
            )}
          </section>
          {sportPackages.length > 0 ? (
            <section className="sec">
              <h2>{t('svc.packages')}</h2>
              <div className="cols2">{sportPackages.map((p) => <PackageCard key={p.id} item={p} t={t} viewer={viewer} path={path} />)}</div>
            </section>
          ) : null}
        </div>
        <aside className="sec stick">
          <h2>{t('svc.coach.price')}</h2>
          <div className="svc-row">
            <span>{t('svc.coach.single')}</span>
            <b className="num">{yuan(coach.hourlyRateFen)}</b>
          </div>
          <p className="svc-note">{t('p4.lesson.price.note')}</p>
          <div className="svc-gap svc-form">
            <a href="#book" className="btn">{t('svc.coach.bookSingle')}</a>
          </div>
        </aside>
      </div>
    </div>
  );
}
