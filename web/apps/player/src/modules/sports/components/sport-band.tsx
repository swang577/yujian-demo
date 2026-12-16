import Link from 'next/link';
import { SportIcon } from '@/components/icons';
import type { Translate } from '@/lib/i18n';
import type { Sport } from '../lib/types';

export function sportName(sport: Sport, locale: 'zh-CN' | 'en'): string {
  return locale === 'en' ? sport.nameEn || sport.id : sport.nameZh || sport.name;
}

/** A sport owns a colour band and an icon. Closed sports stay neutral and say so in text. */
export function SportBand({ sport, locale, t, href }: { sport: Sport; locale: 'zh-CN' | 'en'; t: Translate; href?: string }) {
  const tone = sport.open ? (sport.id === 'fencing' ? 'navy' : sport.id === 'badminton' ? 'green' : 'open') : 'closed';
  return (
    <Link href={href ?? `/sports/${sport.id}`} className={`sportband sportband-${tone}`}>
      <span className="sportband-icon">
        <SportIcon iconKey={sport.iconKey} size={30} />
      </span>
      <span className="sportband-text">
        <strong className="sportband-name">{sportName(sport, locale)}</strong>
        <span className="sportband-state">{sport.open ? t('sports.open') : t('sports.closed')}</span>
      </span>
      <span className="sportband-go" aria-hidden="true">
        →
      </span>
    </Link>
  );
}
