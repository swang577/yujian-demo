import Link from 'next/link';
import { Art } from '@/components/demo-icons';
import { CommComposer } from '@/components/comm-composer';
import { CommPost } from '@/components/comm-post';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import type { DictKey } from '@/lib/i18n';
import { isFeed } from '@/lib/comm-types';
import { loadViewer, openGet } from '@/lib/svc-data';
import { loadCapabilities } from '@/lib/data';
import { moduleOn } from '@/modules/register';
import { sportColor } from '@/lib/svc-types';
import '@/components/svc.css';

export const generateMetadata = pageTitle('comm.title');

const SPORTS = ['fencing', 'badminton'] as const;
const TABS = ['all', 'circles', 'meet', 'qa', 'events'] as const;
type Tab = (typeof TABS)[number];

export default async function CommunityPage({ searchParams }: { searchParams: Promise<{ sport?: string; tab?: string; cursor?: string }> }) {
  const { t } = await getI18n();
  const query = await searchParams;
  const sport = SPORTS.find((s) => s === query.sport) ?? null;
  const tab: Tab = TABS.find((x) => x === query.tab) ?? 'all';
  const href = (next: { sport?: string | null; tab?: Tab; cursor?: string }) => {
    const p = new URLSearchParams();
    const s = next.sport === undefined ? sport : next.sport;
    const tb = next.tab ?? tab;
    if (s) p.set('sport', s);
    if (tb !== 'all') p.set('tab', tb);
    if (next.cursor) p.set('cursor', next.cursor);
    const q = p.toString();
    return q ? `/community?${q}` : '/community';
  };
  const viewer = await loadViewer(href({}));
  const eventsOn = moduleOn(await loadCapabilities(), 'events');
  const showsFeed = tab === 'all' || tab === 'qa';
  const feedQuery = new URLSearchParams({ limit: '20' });
  if (sport) feedQuery.set('sportId', sport);
  if (tab === 'qa') feedQuery.set('type', 'question');
  if (query.cursor) feedQuery.set('cursor', query.cursor);
  const feed = showsFeed ? await openGet(`community/feed?${feedQuery.toString()}`, isFeed) : null;

  return (
    <div className="wrap">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('comm.title')}
      </div>
      <div className="sh">
        <div>
          <h1>{t('comm.heading')}</h1>
          <p>{t('comm.sub')}</p>
        </div>
        <CommComposer signedIn={viewer.signedIn} sportId={sport} />
      </div>
      <nav className="tabs">
        {TABS.map((x) => (
          <Link key={x} href={href({ tab: x })} className={x === tab ? 'on' : undefined} aria-current={x === tab ? 'page' : undefined}>
            {t(`comm.tab.${x}` as DictKey)}
          </Link>
        ))}
      </nav>
      <div className="adm" style={{ paddingTop: 4 }}>
        <nav className="side" aria-label={t('comm.sports')}>
          <Link href={href({ sport: null })} className={sport ? undefined : 'on'}>{t('comm.allSports')}</Link>
          <b>{t('comm.sports')}</b>
          {SPORTS.map((s) => (
            <Link key={s} href={href({ sport: s })} className={s === sport ? 'on' : undefined}>
              <span className="sdot" style={{ background: sportColor(s) }} />
              {t(`nav.${s}` as DictKey)}
            </Link>
          ))}
        </nav>
        <div>
          {tab === 'circles' ? (
            <div className="sgrid">
              {SPORTS.filter((s) => !sport || s === sport).map((s) => (
                <Link key={s} href={href({ sport: s, tab: 'all' })} className="stile">
                  <span className="si" style={{ background: sportColor(s) }}>
                    <Art name={s === 'fencing' ? 'mask' : 'badminton'} />
                  </span>
                  <b>{t(`nav.${s}` as DictKey)}</b>
                  <small>{t('comm.circle.enter')}</small>
                </Link>
              ))}
            </div>
          ) : null}
          {(tab === 'meet' || tab === 'events') && eventsOn ? (
            <section className="sec">
              <p>{t(tab === 'meet' ? 'play.meet.sub' : 'play.events.sub')}</p>
              <Link className="btn" href={`/${tab}${sport ? `?sport=${sport}` : ''}`}>
                {t(tab === 'meet' ? 'games.find' : 'play.allCups')}
              </Link>
            </section>
          ) : tab === 'meet' || tab === 'events' ? (
            <section className="sec">
              <span className="tag">{t('landing.soon')}</span>
              <p>{t(tab === 'meet' ? 'comm.meet.soon' : 'comm.events.soon')}</p>
            </section>
          ) : null}
          {feed && !feed.ok ? <ServerError error={feed.error} /> : null}
          {feed?.ok ? (
            feed.data.items.length > 0 ? (
              <>
                <div className="cols2">
                  {feed.data.items.map((p) => (
                    <CommPost key={p.id} post={p} viewerId={viewer.accountId} />
                  ))}
                </div>
                {feed.data.nextCursor ? (
                  <p className="svc-gap">
                    <Link href={href({ cursor: feed.data.nextCursor })} className="btn o sm">{t('comm.more')}</Link>
                  </p>
                ) : null}
              </>
            ) : (
              <p className="tip">{t('comm.empty')}</p>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
