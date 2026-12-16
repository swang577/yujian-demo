/** Public shapes of `GET /v1/clubs/**` (backend `clubs.views.ts`). */
export type ClubSport = 'badminton' | 'fencing';
export const CLUB_SPORTS: readonly ClubSport[] = ['badminton', 'fencing'];

export type Venue = {
  id: string;
  tenantId: string;
  clubName: string;
  name: string;
  addressLine: string;
  cityCode: string;
  cityName: string;
  districtCode: string;
  districtName: string;
  sports: string[];
  unitCount: number | null;
  note: string;
};
export type ClubListItem = { tenantId: string; displayName: string; sports: string[]; venues: Venue[] };
export type ClubList = { items: ClubListItem[]; nextCursor: string | null };
export type Club = ClubListItem & { intro: string; publicPhone: string | null };
export type Region = { code: string; name: string; count: number };
export type ClubFilters = { cities: Array<Region & { districts: Region[] }> };

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export const isVenue = (v: unknown): v is Venue =>
  record(v) && typeof v.id === 'string' && typeof v.tenantId === 'string' && typeof v.name === 'string' && Array.isArray(v.sports);
const isItem = (v: unknown): v is ClubListItem =>
  record(v) && typeof v.tenantId === 'string' && typeof v.displayName === 'string' && Array.isArray(v.sports) && Array.isArray(v.venues) && v.venues.every(isVenue);
export const isClubList = (v: unknown): v is ClubList => record(v) && Array.isArray(v.items) && v.items.every(isItem);
export const isClub = (v: unknown): v is Club => isItem(v) && typeof (v as unknown as Club).intro === 'string';
export const isClubFilters = (v: unknown): v is ClubFilters =>
  record(v) && Array.isArray(v.cities) && v.cities.every((c) => record(c) && typeof c.code === 'string' && Array.isArray(c.districts));
