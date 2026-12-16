import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Art } from '@/components/demo-icons';
import { ServerError } from '@/components/server-error';
import { PlayLinks } from '@/components/play-links';
import { moduleOn } from '@/modules/register';
import { loadActiveMemberId, loadCapabilities, loadGuide, loadHouseholds, loadMe, loadSport } from '@/lib/data';
import { getI18n } from '@/lib/i18n/server';
import { NotifyMe } from '@/modules/sports/components/notify-me';
import { sportName } from '@/modules/sports/components/sport-band';
import type { DictKey } from '@/lib/i18n';

const SLUG = /^[a-z][a-z0-9-]{0,31}$/;

export async function generateMetadata({ params }: { params: Promise<{ sportId: string }> }) {
  const { sportId } = await params;
  if (!SLUG.test(sportId)) return {};
  const [{ locale }, sport] = await Promise.all([getI18n(), loadSport(sportId)]);
  return sport.ok ? { title: sportName(sport.data, locale) } : {};
}

export default async function SportPage({ params }: { params: Promise<{ sportId: string }> }) {
  const { sportId } = await params;
  if (!SLUG.test(sportId)) notFound();
  const { t, locale } = await getI18n();
  const sport = await loadSport(sportId);
  if (!sport.ok) {
    if (sport.status === 404) notFound();
    return (
      <div className="page">
        <ServerError error={sport.error} />
      </div>
    );
  }
  const s = sport.data;
  const [guide, me, caps] = await Promise.all([loadGuide(sportId, locale), loadMe(), loadCapabilities()]);
  const eventsOn = moduleOn(caps, 'events');
  const clubsOn = moduleOn(caps, 'clubs');
  const signedIn = me.ok;
  let fillHref: string | null = null;
  let fillName = '';
  if (signedIn && s.open) {
    const [households, activeId] = await Promise.all([loadHouseholds(), loadActiveMemberId()]);
    const members = households.ok ? households.data.flatMap((h) => h.members) : [];
    const active = members.find((m) => m.id === activeId);
    if (active) {
      fillName = active.name;
      fillHref = active.status === 'active' ? `/family/members/${active.id}/sports/${s.id}` : `/family/members/${active.id}/consent`;
    }
  }
  const levels = s.levels?.[0];
  const color = !s.open ? '#6B7580' : s.id === 'fencing' ? '#17324F' : '#0B7A5C';
  const tabs = s.id === 'fencing' ? (['gear', 'services', 'meet', 'events', 'clubs', 'community'] as const) : (['gear', 'court', 'meet', 'events', 'clubs', 'string', 'community'] as const);
  const quick = s.id === 'fencing' ? (['check', 'equipment', 'guide', 'trade'] as const) : (['court', 'meet', 'string', 'racket'] as const);
  /** Hub links that have a screen go there; the rest keep the honest "coming soon" page. */
  const hubHref = (key: string) =>
    (eventsOn && (key === 'meet' || key === 'events')) || (clubsOn && key === 'clubs') ? `/${key}?sport=${s.id}` :
    key === 'court' ? '/court' : key === 'gear' ? `/mall?sport=${s.id}` : key === 'services' || key === 'community' ? `/${key}?sport=${s.id}` : key === 'guide' ? '#guide' : `/soon/${key}`;
  const QUICK_ICON = { check: 'check', equipment: 'mask', guide: 'kid', trade: 'swap', court: 'map', meet: 'adult', string: 'swap', racket: 'grid' } as const;

  const hero = (
    <div className="hubh" data-photo={s.id} style={{ backgroundColor: color }}>
      <div className="wrap">
        <span className="pill">{s.open ? t(`duo.${s.id}.pill` as DictKey) : t('sports.later')}</span>
        {fillName ? <span className="pill">{t('sport.playing', { name: fillName })}</span> : null}
        <h1>{sportName(s, locale)}</h1>
        <p>{s.open ? t(`sport.${s.id}.tagline` as DictKey) : guide.ok ? guide.data.what : ''}</p>
        {s.open ? (
          <nav className="htabs" aria-label={sportName(s, locale)}>
            <Link href={`/sports/${s.id}`} className="on" aria-current="page">
              {t('sport.tab.overview')}
            </Link>
            {tabs.filter((tab) => clubsOn || tab !== 'clubs').map((tab) => (
              <Link key={tab} href={hubHref(tab)}>
                {tab === 'events' && eventsOn ? t('ev.title') : t(`channel.${tab}` as DictKey)}
              </Link>
            ))}
          </nav>
        ) : null}
      </div>
    </div>
  );

  if (!s.open) {
    return (
      <>
        {hero}
        <div className="wrap hub-body">
          <div className="sec closed-card">
            <h2>{t('sport.notOpen', { name: sportName(s, locale) })}</h2>
            <p>{t('sport.notOpen.body')}</p>
            <NotifyMe sportId={s.id} signedIn={signedIn} />
            <Link href="/sports" className="btn o">
              {t('sport.seeOpen')}
            </Link>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {hero}
      <div className="wrap hub-body">
        <div className="qk">
          {quick.map((q) => (
            <Link key={q} href={hubHref(q)}>
              <span className="qi" style={{ background: color }}>
                <Art name={QUICK_ICON[q]} />
              </span>
              <b>{t(`channel.${q}` as DictKey)}</b>
              <span>{q === 'court' ? t('bk.tonight.signin.short') : q === 'guide' ? t('p4.guide.below') : q === 'meet' && eventsOn ? t('play.meet.sub') : t('landing.soon')}</span>
            </Link>
          ))}
        </div>

        <PlayLinks t={t} sport={s.id} eventsOn={eventsOn} clubsOn={clubsOn} rankingsOn={moduleOn(caps, 'rankings')} />

        <div className="sec stk">
          <div>
            <b>{fillName ? t('sports.fill', { name: fillName }) : t('sport.profile')}</b>
            <span>{fillHref ? t('sport.profile.hint') : t('sports.signinToFill')}</span>
          </div>
          {fillHref ? (
            <Link href={fillHref} className="btn">
              {t('sport.profile.fill')}
            </Link>
          ) : !signedIn ? (
            <Link href={`/login?next=${encodeURIComponent(`/sports/${s.id}`)}`} className="btn">
              {t('auth.login')}
            </Link>
          ) : (
            <Link href="/family" className="btn o">
              {t('me.family')}
            </Link>
          )}
        </div>

        {guide.ok ? (
          <>
            <div className="two" id="guide">
              <div className="sec">
                <h2>{t('sports.whatIs', { name: sportName(s, locale) })}</h2>
                <p>{guide.data.what}</p>
                <p className="soft">{guide.data.who}</p>
                {guide.data.types.map((ty) => (
                  <div key={ty.name} className="src">
                    <b>{ty.name}</b>
                    <span>{ty.summary}</span>
                  </div>
                ))}
              </div>
              <div className="sec">
                <h2>{t('sports.cost')}</h2>
                <table>
                  <tbody>
                    {guide.data.cost.map((c) => (
                      <tr key={c.item}>
                        <td>{c.item}</td>
                        <td className="n num">{c.range}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className={levels && guide.data.faq.length > 0 ? 'two' : undefined}>
              {levels ? (
                <div className="sec">
                  <h2>{t('sports.levels')}</h2>
                  <table>
                    <tbody>
                      {Array.from({ length: levels.max - levels.min + 1 }, (_, i) => levels.min + i).map((n) => (
                        <tr key={n}>
                          <td>
                            <span className="lvb">{n}</span>
                          </td>
                          <td>{locale === 'en' ? t(`sport.level.${n}` as DictKey) : (levels.labels[String(n)] ?? t(`sport.level.${n}` as DictKey))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {guide.data.faq.length > 0 ? (
                <div className="sec">
                  <h2>{t('sports.faq')}</h2>
                  {guide.data.faq.map((f) => (
                    <div key={f.question} className="rv">
                      <b>{f.question}</b>
                      <p className="soft">{f.answer}</p>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </>
        ) : (
          <ServerError error={guide.error} />
        )}
      </div>
    </>
  );
}
