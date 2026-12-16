import Link from 'next/link';
import { CoachCard, ClassCard, PackageCard, sportName } from '@/components/svc-cards';
import { Art, type ArtName } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { PackageBuy } from '@/components/p4-package-buy';
import { loadCapabilities } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { bookingVenue } from '@/modules/booking/lib/venue';
import type { DictKey } from '@/lib/i18n';
import { loadCoaches, loadPackages, loadTemplates, loadViewer } from '@/lib/svc-data';
import { asWeapon, listUnder, sportColor, WEAPONS, type Balance } from '@/lib/svc-types';
import { serverGet } from '@/lib/server-fetch';
import { formatDate } from '@/lib/time';
import { moduleOn } from '@/modules/register';

export const generateMetadata = pageTitle('svc.title');

const SPORTS = ['fencing', 'badminton'] as const;
type SportId = (typeof SPORTS)[number];

const QUICK: Record<SportId, Array<{ key: string; href: string; icon: ArtName; bg: string }>> = {
  badminton: [
    { key: 'court', href: '/court', icon: 'grid', bg: '#0B7A5C' },
    { key: 'meet', href: '/meet?sport=badminton', icon: 'adult', bg: '#2A4D7A' },
    { key: 'string', href: '/stringing', icon: 'swap', bg: '#8A5A12' },
    { key: 'racket', href: '/soon/racket', icon: 'badminton', bg: '#A8342B' },
  ],
  fencing: [
    { key: 'check', href: '/soon/check', icon: 'check', bg: '#17324F' },
    { key: 'equipment', href: '/soon/equipment', icon: 'mask', bg: '#2A4D7A' },
    { key: 'guide', href: '/sports/fencing#guide', icon: 'kid', bg: '#8A5A12' },
    { key: 'trade', href: '/soon/trade', icon: 'swap', bg: '#A8342B' },
  ],
};

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ sport?: string; weapon?: string }> }) {
  const { t, locale } = await getI18n();
  const query = await searchParams;
  const sport: SportId = query.sport === 'fencing' ? 'fencing' : 'badminton';
  // fencing only: the backend filters coaches and classes by weapon
  const weapon = sport === 'fencing' ? asWeapon(query.weapon) : null;
  const viewer = await loadViewer(`/services?sport=${sport}`);
  const [caps, coaches, templates, packages] = await Promise.all([loadCapabilities(), loadCoaches(), loadTemplates(), loadPackages()]);
  const [shownCoaches, shownTemplates] = weapon ? await Promise.all([loadCoaches(weapon), loadTemplates(weapon)]) : [coaches, templates];
  const sportCoaches = shownCoaches.items.filter((c) => c.sportId === sport);
  const sportClasses = shownTemplates.items.filter((c) => c.sportId === sport);
  const sportPackages = packages.items.filter((p) => p.sportId === sport || p.sportId === null);
  const balances =
    viewer.activeMemberId && moduleOn(caps, 'packages')
      ? await serverGet(`packages/members/${viewer.activeMemberId}/balances`, listUnder<'packages', Balance>('packages'))
      : null;
  const error = shownCoaches.error ?? shownTemplates.error ?? packages.error;
  const venue = bookingVenue();

  return (
    <div className="wrap">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / {t('svc.title')}
      </div>
      <h1 className="sr-only">{t('svc.title')}</h1>
      <div className="adm" style={{ paddingTop: 8 }}>
        <nav className="side" aria-label={t('svc.sports')}>
          <b>{t('svc.sports')}</b>
          {SPORTS.map((id) => (
            <Link key={id} href={`/services?sport=${id}`} className={id === sport ? 'on' : undefined} aria-current={id === sport ? 'page' : undefined}>
              <span className="sdot" style={{ background: sportColor(id) }} />
              {sportName(t, id)}
              <em className="cnt">{coaches.items.filter((c) => c.sportId === id).length}</em>
            </Link>
          ))}
        </nav>
        <div>
          <div className="fhead" data-photo={sport} style={{ backgroundColor: sportColor(sport) }}>
            <span className="si">
              <Art name={sport === 'fencing' ? 'mask' : 'badminton'} />
            </span>
            <div>
              <b>{sportName(t, sport)}</b>
              <span>{t('svc.counts', { coaches: sportCoaches.length, classes: sportClasses.length, packages: sportPackages.length })}</span>
            </div>
            <Link href={`/sports/${sport}`} className="btn w sm">{t('svc.sportHome', { sport: sportName(t, sport) })}</Link>
          </div>
          <div className="qk">
            {QUICK[sport].map((q) => (
              <Link key={q.key} href={q.key === 'meet' && !moduleOn(caps, 'events') ? '/soon/meet' : q.href}>
                <span className="qi" style={{ background: q.bg }}>
                  <Art name={q.icon} />
                </span>
                <b>{t(`svc.qk.${q.key}` as DictKey)}</b>
                <span>{t(`svc.qk.${q.key}.sub` as DictKey)}</span>
              </Link>
            ))}
          </div>

          {sport === 'fencing' ? (
            <nav className="chips svc-gap" aria-label={t('sport.fencing.weapon')}>
              {[null, ...WEAPONS].map((w) => (
                <Link key={w ?? 'all'} href={w ? `/services?sport=fencing&weapon=${w}` : '/services?sport=fencing'} aria-current={w === weapon ? 'page' : undefined}>
                  {w ? t(`sport.weapon.${w}`) : t('svc.weapon.all')}
                </Link>
              ))}
            </nav>
          ) : null}
          {error && !error.ok ? <ServerError error={error.error} /> : null}
          {balances?.ok && balances.data.packages.length > 0 ? (
            <details className="sec" id="packages">
              <summary style={{ fontWeight: 600, cursor: 'pointer' }}>{t('svc.pkg.mine')} · {balances.data.packages.length}</summary>
              {balances.data.packages.map((b) => (
                <div key={b.id} className="svc-row">
                  <div>
                    <b>{b.name}</b>
                    <span>{t('svc.pkg.expires', { date: formatDate(b.expiresAt, locale) })}</span>
                  </div>
                  <span className="svc-acts">
                    <span className="tag g">{t('svc.pkg.balance', { n: b.sessionBalance })}</span>
                    {viewer.activeMemberId && packages.items.some((p) => p.id === b.productId) ? (
                      <PackageBuy
                        product={packages.items.find((p) => p.id === b.productId)!}
                        viewer={viewer}
                        path={`/services?sport=${sport}`}
                        renew={{ memberPackageId: b.id, memberId: viewer.activeMemberId }}
                      />
                    ) : null}
                  </span>
                </div>
              ))}
            </details>
          ) : null}

          {moduleOn(caps, 'coaching') ? (
            <section className="sec">
              <h2>
                {t('svc.coaches')}
                <span className="svc-h2n">{t('svc.coachCount', { n: sportCoaches.length })}</span>
              </h2>
              {sportCoaches.length > 0 ? (
                <div className="cols2">{sportCoaches.map((c) => <CoachCard key={c.id} coach={c} t={t} locale={locale} />)}</div>
              ) : (
                <p className="meta">{t('svc.coaches.empty')}</p>
              )}
            </section>
          ) : null}

          {moduleOn(caps, 'classes') ? (
            <section className="sec">
              <h2>
                {t('svc.classes')}
                <span className="svc-h2n">{t('svc.classCount', { n: sportClasses.length })}</span>
              </h2>
              {sportClasses.length > 0 ? (
                <div className="cols2">{sportClasses.map((c) => <ClassCard key={c.id} item={c} t={t} />)}</div>
              ) : (
                <p className="meta">{t('svc.classes.empty')}</p>
              )}
            </section>
          ) : null}

          {moduleOn(caps, 'packages') ? (
            <section className="sec">
              <h2>{t('svc.packages')}</h2>
              {sportPackages.length > 0 ? (
                <div className="cols2">{sportPackages.map((p) => <PackageCard key={p.id} item={p} t={t} viewer={viewer} path={`/services?sport=${sport}`} />)}</div>
              ) : (
                <p className="meta">{t('svc.packages.empty')}</p>
              )}
            </section>
          ) : null}

          <section className="sec">
            <h2>{t('svc.venues')}</h2>
            {sport === venue.sportId ? (
              <div className="co">
                <Link href="/venue" className="lk3">{venue.name}</Link>
                <div className="meta">{venue.area}</div>
                <div className="ft">
                  <span />
                  <Link href="/court" className="btn sm">{t('svc.qk.court')}</Link>
                </div>
              </div>
            ) : moduleOn(caps, 'clubs') ? null : (
              <>
                <span className="tag">{t('landing.soon')}</span>
                <p className="meta">{t('svc.venues.note')}</p>
              </>
            )}
            {moduleOn(caps, 'clubs') ? (
              <p className="svc-gap">
                <Link href={`/clubs?sport=${sport}`} className="btn o">
                  {t('play.allClubs')}
                </Link>
              </p>
            ) : null}
          </section>

          {(['special', 'rental'] as const).map((k) => (
            <section key={k} className="sec">
              <h2>{t(`svc.${k}`)}</h2>
              <span className="tag">{t('landing.soon')}</span>
              <p className="meta">{t(`svc.${k}.note`)}</p>
            </section>
          ))}
          <section className="sec svc-flex">
            <div>
              <b>{t('svc.pickup')}</b>
              <div className="meta">{t('svc.pickup.body')}</div>
            </div>
            <Link href="/soon/support" className="btn sm o">{t('svc.pickup.cta')}</Link>
          </section>
        </div>
      </div>
    </div>
  );
}
