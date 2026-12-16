import './svc.css';
import Link from 'next/link';
import type { Locale, Translate } from '@/lib/i18n';
import { isFeed } from '@/lib/comm-types';
import { loadCoaches, openGet } from '@/lib/svc-data';
import { coachName, yuan } from '@/lib/svc-types';

/** The demo's closing row on the home page: coaches, events (only while the module is off) and community posts. */
export async function SvcHomeBlocks({ t, locale, eventsOn = false }: { t: Translate; locale: Locale; eventsOn?: boolean }) {
  const [coaches, feed] = await Promise.all([loadCoaches(), openGet('community/feed?limit=3', isFeed)]);
  const block = (title: string, href: string, children: React.ReactNode) => (
    <div className="sec">
      <div className="sh">
        <h2>{title}</h2>
        <Link href={href}>{t('home.more')}</Link>
      </div>
      {children}
    </div>
  );
  return (
    <section className="band" lang={locale}>
      <div className={eventsOn ? 'cols2' : 'cols3'}>
        {block(
          t('home.coaches'),
          '/services',
          coaches.items.length > 0 ? (
            coaches.items.slice(0, 3).map((c) => (
              <Link key={c.id} href={`/services/coaches/${c.id}`} className="svc-row">
                <b>{coachName(c)}</b>
                <span>{`${yuan(c.hourlyRateFen)}${t('svc.perHour')}`}</span>
              </Link>
            ))
          ) : (
            <p className="meta">{t('svc.coaches.empty')}</p>
          ),
        )}
        {/* with the module on, upcoming tournaments are listed once, higher up the page */}
        {eventsOn
          ? null
          : block(
              t('home.events'),
              '/soon/events',
              <>
                <span className="tag">{t('landing.soon')}</span>
                <p>{t('soon.events.body')}</p>
              </>,
            )}
        {block(
          t('home.posts'),
          '/community',
          feed.ok && feed.data.items.length > 0 ? (
            feed.data.items.map((p) => (
              <Link key={p.id} href={`/community/posts/${p.id}`} className="svc-row">
                <b>{p.title ?? p.body.slice(0, 30)}</b>
                <span>{t('comm.comments', { n: p.commentCount })}</span>
              </Link>
            ))
          ) : (
            <p className="meta">{t('comm.empty')}</p>
          ),
        )}
      </div>
    </section>
  );
}
