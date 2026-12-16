/** Form state, the exact request bodies and their checks (backend `clubs.dto.ts`). */
import { isRegion } from './regions';
import type { Profile, Sport, UnpublishedLocation, Venue } from './types';

export type ProfileValues = { displayName: string; intro: string; sports: Sport[]; publicPhone: string; acceptsPlayerRanked: boolean };

export function profileValues(profile: Profile | null, fallbackName: string): ProfileValues {
  // text waiting for a moderator is what the merchant last typed: edit that, not the older approved copy
  return {
    displayName: (profile?.pendingText?.displayName ?? profile?.displayName) || fallbackName,
    intro: profile?.pendingText?.intro ?? profile?.intro ?? '',
    sports: profile?.sports ?? [],
    publicPhone: profile?.publicPhone ?? '',
    acceptsPlayerRanked: profile?.acceptsPlayerRanked ?? true,
  };
}

const PHONE = /^\+?\d[\d-]{6,19}$/;
export type ProfileProblem = 'name' | 'sports' | 'phone';

export function profileProblems(v: ProfileValues): ProfileProblem[] {
  const out: ProfileProblem[] = [];
  const name = v.displayName.trim();
  if (name.length < 2 || name.length > 60) out.push('name');
  if (v.sports.length === 0) out.push('sports');
  if (v.publicPhone.trim() && !PHONE.test(v.publicPhone.trim())) out.push('phone');
  return out;
}

export function profileBody(v: ProfileValues, profile: Profile | null) {
  return {
    displayName: v.displayName.trim(),
    intro: v.intro.trim(),
    sports: v.sports,
    publicPhone: v.publicPhone.trim() || null,
    // the console has no cover upload yet: keep whatever is set
    coverAssetId: profile?.coverAssetId ?? null,
    acceptsPlayerRanked: v.acceptsPlayerRanked,
    version: profile?.version ?? 0,
  };
}

export type VenueValues = { cityCode: string; districtCode: string; sports: Sport[]; unitCount: string; note: string };

export function venueValues(source: Venue | UnpublishedLocation, clubSports: Sport[]): VenueValues {
  const venue = 'id' in source ? source : null;
  const known = isRegion(source.cityCode, source.districtCode);
  return {
    cityCode: known ? source.cityCode! : '',
    districtCode: known ? source.districtCode! : '',
    sports: venue?.sports ?? clubSports,
    unitCount: venue?.unitCount?.toString() ?? '',
    note: venue?.pendingText?.note ?? venue?.note ?? '',
  };
}

export type VenueProblem = 'region' | 'sports' | 'units';

export function venueProblems(v: VenueValues): VenueProblem[] {
  const out: VenueProblem[] = [];
  if (!isRegion(v.cityCode, v.districtCode)) out.push('region');
  if (v.sports.length === 0) out.push('sports');
  const units = v.unitCount.trim();
  if (units && !(/^\d+$/.test(units) && Number(units) >= 1 && Number(units) <= 200)) out.push('units');
  return out;
}

export function venueBody(v: VenueValues) {
  return {
    cityCode: v.cityCode,
    districtCode: v.districtCode,
    sports: v.sports,
    unitCount: v.unitCount.trim() ? Number(v.unitCount) : null,
    note: v.note.trim(),
  };
}
