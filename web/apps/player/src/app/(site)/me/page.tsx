import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { LanguageToggle } from '@/components/language-toggle';
import { MemberPills } from '@/components/member-pills';
import { PlayLinks } from '@/components/play-links';
import { SvcLockerSection } from '@/components/svc-locker-section';
import { MyClasses } from '@/components/p4-my-classes';
import { GuestLinkOffers, type GuestOffer } from '@/components/p4-guest-links';
import { serverGet } from '@/lib/server-fetch';
import { formatDate } from '@/lib/time';
import { requireSession } from '@/lib/guard';
import { loadActiveMemberId, loadCapabilities, loadHouseholds, loadMe, loadMember } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import type { DictKey } from '@/lib/i18n';
import { LogoutButton } from '@/modules/identity/components/logout-button';
import { footToNumber } from '@/modules/profiles/lib/body';
import { moduleOn } from '@/modules/register';

export const generateMetadata = pageTitle('me.title');

export default async function MePage() {
  const { t, locale } = await getI18n();
  const me = await loadMe();
  requireSession(me, '/me');
  if (!me.ok) return <div className="wrap"><ServerError error={me.error} /></div>;
  const [households, caps] = await Promise.all([loadHouseholds(), loadCapabilities()]);
  const familyOn = moduleOn(caps, 'profiles') && moduleOn(caps, 'consent');
  const members = familyOn && households.ok ? households.data.flatMap((h) => h.members) : [];
  const activeId = members.length > 0 ? await loadActiveMemberId() : null;
  const summary = members.find((m) => m.id === activeId) ?? members[0];
  const detail = summary && summary.status === 'active' ? await loadMember(summary.id) : null;
  const m = detail?.ok ? detail.data : null;
  const foot = m ? footToNumber(m.body.foot) : null;
  const offers = await serverGet<{ offers: GuestOffer[] }>('front-desk/me/guest-link-offers');
  const classMember = summary && summary.status === 'active' && moduleOn(caps, 'classes') ? summary : null;
  const roleLabel = (r: string) => (r === 'athlete' || r === 'guardian' || r === 'coach' ? t(`me.role.${r}` as DictKey) : t('me.role.other'));
  const filled = m ? [m.body.h, m.body.wt, foot].filter((v) => v !== null).length : 0;
  const sportLabel = summary?.sport === 'fencing' || summary?.sport === 'badminton' ? t(`nav.${summary.sport}` as DictKey) : null;
  const bodyRows: Array<[DictKey, number | null, DictKey]> = m
    ? [
        ['member.height', m.body.h, 'common.cm'],
        ['member.weight', m.body.wt, 'common.kg'],
        ['member.foot', foot, 'common.cm'],
      ]
    : [];

  return (
    <div className="wrap">
      <h1 className="sr-only">{t('me.title')}</h1>
      {members.length > 0 && summary ? <MemberPills members={members} activeId={summary.id} /> : null}
      {me.data.deletionScheduledAt ? (
        <p className="tip" role="status">
          {t('p4.del.banner', { date: formatDate(me.data.deletionScheduledAt, locale) })} · <Link href="/me/account#delete">{t('p4.del.manage')}</Link>
        </p>
      ) : null}
      <div className="dash">
        <div>
          {summary ? (
            <div className="idc">
              <div className="bnd" style={{ background: summary.sport === 'badminton' ? '#0B7A5C' : '#17324F' }}>
                <span>{sportLabel ? t('me.card', { sport: sportLabel }) : t('me.cardPlain')}</span>
              </div>
              <div className="in">
                <div className="role">{summary.who === 'self' ? t('member.self') : t('member.child')}</div>
                <div className="nm">{summary.name}</div>
                <div className="sub">
                  {t('member.age', { n: summary.age })} · {summary.status === 'active' ? t('member.status.active') : t('member.status.pending')}
                </div>
                {m ? (
                  <>
                    <div className="kv">
                      {bodyRows.map(([label, value, unit]) => (
                        <div key={label}>
                          <b>{value === null ? t('body.none') : `${value} ${t(unit)}`}</b>
                          <span>{t(label)}</span>
                        </div>
                      ))}
                    </div>
                    <div className="completeness">
                      <div>
                        <span>{t('me.completeness')}</span>
                        <span>{filled}/3</span>
                      </div>
                      <div className="bar">
                        <i style={{ width: `${(filled / 3) * 100}%` }} />
                      </div>
                    </div>
                  </>
                ) : null}
                <Link href={summary.status === 'active' ? `/family/members/${summary.id}` : `/family/members/${summary.id}/consent`} className="btn o sm card-go">
                  {summary.status === 'active' ? t('me.openProfile') : t('member.pendingBanner.cta')}
                </Link>
              </div>
            </div>
          ) : null}
          <section className="sec account" aria-labelledby="acct-h">
            <h2 id="acct-h">{t('me.account')}</h2>
            <div className="src">
              <b className="num">{me.data.phoneMasked}</b>
              <span>{me.data.roles.map(roleLabel).join(' · ')}</span>
            </div>
          </section>
        </div>

        <div>
          <PlayLinks t={t} mine eventsOn={moduleOn(caps, 'events')} clubsOn={moduleOn(caps, 'clubs')} rankingsOn={moduleOn(caps, 'rankings')} />
          <nav className="sec" aria-label={t('me.settings')}>
            <h2>{t('me.settings')}</h2>
            <MenuRow href="/bookings" label={t('bx.mine.title')} note={t('bx.mine.sub')} />
            {familyOn ? <MenuRow href="/family" label={t('me.family')} note={t('common.items', { n: members.length })} /> : null}
            {moduleOn(caps, 'member-card') ? <MenuRow href="/me/card" label={t('bx.card.title')} /> : null}
            <MenuRow href="/me/sessions" label={t('me.sessions')} />
            <MenuRow href="/notifications" label={t('channel.notifications')} />
            <MenuRow href="/notifications#prefs" label={t('comm.msg.prefs')} />
            {moduleOn(caps, 'consent') ? <MenuRow href="/me/privacy" label={t('me.privacy')} /> : null}
            <MenuRow href="/me/account" label={t('p4.account')} />
            {moduleOn(caps, 'feedback') ? <MenuRow href="/me/feedback" label={t('store.fb.title')} /> : null}
            {moduleOn(caps, 'stringing') ? <MenuRow href="/stringing" label={t('store.str.title')} /> : null}
            {moduleOn(caps, 'shop') ? <MenuRow href="/mall/orders" label={t('store.orders')} /> : null}
            <div className="src">
              {t('me.language')}
              <LanguageToggle />
            </div>
          </nav>
          {summary && summary.status === 'active' && moduleOn(caps, 'gear-locker') ? <SvcLockerSection memberId={summary.id} /> : null}
          {classMember ? <MyClasses member={{ id: classMember.id, name: classMember.name }} /> : null}
          {offers.ok && Array.isArray(offers.data.offers) ? <GuestLinkOffers offers={offers.data.offers.filter((o) => o.status === 'pending')} /> : null}
          {(moduleOn(caps, 'rankings') ? (['me.training'] as const) : (['me.results', 'me.training'] as const)).map((key) => (
            <div key={key} className="sec soon-block">
              <h2>{t(key)}</h2>
              <span className="tag">{t('landing.soon')}</span>
              <p>{t(`${key}.body`)}</p>
            </div>
          ))}
          <div className="sec">
            <h2>{t('me.bookings')}</h2>
            <p className="soft">{t('me.bookings.body')}</p>
            <Link href="/orders" className="btn o">
              {t('upan.orders')}
            </Link>
          </div>
          <LogoutButton />
        </div>
      </div>
    </div>
  );
}

function MenuRow({ href, label, note }: { href: string; label: string; note?: string }) {
  return (
    <Link href={href} className="src">
      {label}
      <span>{note ?? '›'}</span>
    </Link>
  );
}
