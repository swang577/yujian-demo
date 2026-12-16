import './svc.css';
import Link from 'next/link';
import type { Locale, Translate, DictKey } from '@/lib/i18n';
import { asWeapon, coachName, coachTitle, ruleWeekdays, yuan, type ClassTemplate, type Coach, type LessonPackage } from '@/lib/svc-types';
import { SportAvatar } from '@/components/sport-avatar';
import { PackageBuy } from './p4-package-buy';
import type { EnrolViewer } from './svc-enrol';

export function sportName(t: Translate, sportId: string | null | undefined): string {
  return sportId === 'fencing' || sportId === 'badminton' ? t(`nav.${sportId}` as DictKey) : t('svc.mall.general');
}

/** "花剑 / 重剑" for a fencing coach or class; null otherwise. */
export function weaponLabel(t: Translate, weapons: ReadonlyArray<string | null | undefined>): string | null {
  const names = weapons.map(asWeapon).flatMap((w) => (w ? [t(`sport.weapon.${w}`)] : []));
  return names.length > 0 ? names.join(' / ') : null;
}

export function CoachCard({ coach, t, locale }: { coach: Coach; t: Translate; locale: Locale }) {
  const name = coachName(coach);
  const sport = (locale === 'en' ? coach.sport.nameEn : coach.sport.nameZh) ?? sportName(t, coach.sportId);
  const href = `/services/coaches/${coach.id}`;
  return (
    <div className="co">
      <div className="top">
        <SportAvatar name={name} sport={coach.sportId} coach />
        <div>
          <Link href={href} className="lk3">{name}</Link>
          <div className="meta">{[sport, weaponLabel(t, coach.weapons ?? []), coachTitle(coach)].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      <div className="meta">
        {[t('svc.years', { n: coach.yearsExperience }), coach.districtLabel, typeof coach.ratingDisplay === 'number' ? t('svc.rating', { n: coach.ratingDisplay }) : null]
          .filter(Boolean)
          .join(' · ')}
      </div>
      <div className="ft">
        <span className="num" style={{ fontSize: 22 }}>
          {yuan(coach.hourlyRateFen)}
          <small style={{ font: "13px 'Noto Sans SC'", color: 'var(--mute)' }}>{t('svc.perHour')}</small>
        </span>
        <span style={{ display: 'flex', gap: 6 }}>
          <Link href={`${href}?type=trial#book`} className="btn sm o">{t('svc.trial')}</Link>
          <Link href={`${href}#book`} className="btn sm">{t('svc.book')}</Link>
        </span>
      </div>
    </div>
  );
}

export function scheduleLabel(t: Translate, c: Pick<ClassTemplate, 'rrule' | 'startLocalTime'>): string | null {
  const days = ruleWeekdays(c.rrule);
  if (days.length === 0 || !c.startLocalTime) return null;
  return t('svc.class.weekly', { day: days.map((d) => t(`svc.week.${d}` as DictKey)).join(' / '), time: c.startLocalTime });
}

export function ClassCard({ item, t }: { item: ClassTemplate; t: Translate }) {
  const href = `/services/classes/${item.id}`;
  return (
    <div className="co">
      <Link href={href} className="lk3">{item.name}</Link>
      <div className="meta">
        {[weaponLabel(t, [item.weapon]), item.levelLabel, scheduleLabel(t, item), item.durationMinutes ? t('svc.class.duration', { n: item.durationMinutes }) : null].filter(Boolean).join(' · ')}
      </div>
      {item.description ? <div className="meta">{item.description}</div> : null}
      <div className="ft">
        <span className="meta">{t('svc.class.capacity', { n: item.capacity })}</span>
        <Link href={href} className="btn sm">{t('svc.class.view')}</Link>
      </div>
    </div>
  );
}

export function PackageCard({ item, t, viewer, path }: { item: LessonPackage; t: Translate; viewer: EnrolViewer; path: string }) {
  return (
    <div className="co">
      <b>{item.name}</b>
      <div className="meta">{t('svc.pkg.meta', { n: item.sessionCount, days: item.validityDays })}</div>
      <div className="ft">
        <span className="num" style={{ fontSize: 22 }}>{yuan(item.priceFen)}</span>
        <PackageBuy product={{ id: item.id, name: item.name, priceFen: item.priceFen }} viewer={viewer} path={path} />
      </div>
    </div>
  );
}
