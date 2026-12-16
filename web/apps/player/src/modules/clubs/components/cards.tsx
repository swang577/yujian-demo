import Link from 'next/link';
import type { Translate } from '@/lib/i18n';
import { SportAvatar } from '@/components/sport-avatar';
import { sportColor } from '@/lib/svc-types';
import { unitKey } from '../lib/directory';
import { CLUB_SPORTS, type ClubListItem, type ClubSport, type Venue } from '../lib/types';

const known = (sports: readonly string[]) => CLUB_SPORTS.filter((s) => sports.includes(s));

/** Sport dots with names beside them: colour is never the only cue. */
export function SportDots({ sports, t }: { sports: readonly string[]; t: Translate }) {
  return (
    <>
      {known(sports).map((sport: ClubSport) => (
        <span key={sport} className="tag">
          <span className="sdot" style={{ background: sportColor(sport) }} aria-hidden="true" />
          {t(`clubs.sport.${sport}`)}
        </span>
      ))}
    </>
  );
}

export const unitText = (venue: Pick<Venue, 'sports' | 'unitCount'>, t: Translate) =>
  venue.unitCount === null ? null : t(unitKey(venue.sports), { n: venue.unitCount });

export function VenueLine({ venue, t }: { venue: Venue; t: Translate }) {
  return (
    <Link href={`/venues/${venue.id}`} className="cl-venue">
      <b>{venue.name}</b>
      <span>{[venue.districtName, unitText(venue, t)].filter(Boolean).join(' · ')}</span>
    </Link>
  );
}

export function ClubCard({ club, t }: { club: ClubListItem; t: Translate }) {
  return (
    <article className="co cl-head">
      <div className="top">
        <SportAvatar name={club.displayName} sport={club.sports[0]} />
        <div>
          <Link href={`/clubs/${club.tenantId}`} className="lk3">
            {club.displayName}
          </Link>
          <div className="meta">
            <SportDots sports={club.sports} t={t} />
          </div>
        </div>
      </div>
      {club.venues.map((venue) => (
        <VenueLine key={venue.id} venue={venue} t={t} />
      ))}
    </article>
  );
}
