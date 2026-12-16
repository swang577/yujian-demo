/** Shapes of `GET /v1/clubs/me` (backend `clubs.views.ts`). */
export type Sport = 'badminton' | 'fencing';
export const SPORTS: readonly Sport[] = ['badminton', 'fencing'];
export type HiddenBy = 'merchant' | 'admin' | 'system';

export type Profile = {
  tenantId: string;
  displayName: string;
  intro: string;
  sports: Sport[];
  publicPhone: string | null;
  coverAssetId: string | null;
  acceptsPlayerRanked: boolean;
  status: 'draft' | 'published' | 'hidden';
  hiddenBy: HiddenBy | null;
  hiddenReason: string | null;
  pendingText: { displayName: string; intro: string } | null;
  version: number;
};

export type Venue = {
  id: string;
  locationId: string;
  name: string;
  addressLine: string;
  cityCode: string;
  cityName: string;
  districtCode: string;
  districtName: string;
  sports: Sport[];
  unitCount: number | null;
  note: string;
  status: 'published' | 'hidden';
  hiddenBy: HiddenBy | null;
  hiddenReason: string | null;
  pendingText: { name: string; addressLine: string; note: string } | null;
};

export type UnpublishedLocation = { locationId: string; name: string; addressLine: string; cityCode: string | null; districtCode: string | null };

export type MyClub = { profile: Profile | null; venues: Venue[]; unpublishedLocations: UnpublishedLocation[] };
