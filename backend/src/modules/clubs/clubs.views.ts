import { cityName, districtName } from './clubs.regions';
import type { HiddenBy, ProfileStatus } from './clubs.policy';

export interface ProfilePending {
  submissionId: string;
  displayName: string;
  intro: string;
}

export interface VenuePending {
  submissionId: string;
  name: string;
  addressLine: string;
  note: string;
}

export interface ProfileRow {
  tenant_id: string;
  display_name: string;
  intro: string;
  sports: string[];
  public_phone: string | null;
  cover_asset_id: string | null;
  accepts_player_ranked: boolean;
  status: ProfileStatus;
  hidden_reason: string | null;
  hidden_by: HiddenBy | null;
  restore_to: ProfileStatus | null;
  pending_text: ProfilePending | null;
  version: number;
  published_at: Date | null;
  updated_at: Date;
}

export type PublicProfileRow = Pick<
  ProfileRow,
  'tenant_id' | 'display_name' | 'intro' | 'sports' | 'public_phone' | 'cover_asset_id' | 'accepts_player_ranked' | 'published_at'
>;

export interface PublicVenueRow {
  id: string;
  tenant_id: string;
  name: string;
  address_line: string;
  city_code: string;
  district_code: string;
  latitude: number;
  longitude: number;
  sports: string[];
  unit_count: number | null;
  note: string;
}

export interface VenueRow extends PublicVenueRow {
  location_id: string;
  status: 'published' | 'hidden';
  hidden_reason: string | null;
  hidden_by: HiddenBy | null;
  restore_to: 'published' | 'hidden' | null;
  pending_text: VenuePending | null;
  synced_at: Date;
}

/** Allow-list for anonymous responses. Never spread a row into these. */
export function publicVenue(row: PublicVenueRow, clubName: string) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    clubName,
    name: row.name,
    addressLine: row.address_line,
    cityCode: row.city_code,
    cityName: cityName(row.city_code),
    districtCode: row.district_code,
    districtName: districtName(row.district_code),
    latitude: row.latitude,
    longitude: row.longitude,
    sports: row.sports,
    unitCount: row.unit_count,
    note: row.note,
  };
}

export function staffProfile(row: ProfileRow) {
  return {
    tenantId: row.tenant_id,
    displayName: row.display_name,
    intro: row.intro,
    sports: row.sports,
    publicPhone: row.public_phone,
    coverAssetId: row.cover_asset_id,
    acceptsPlayerRanked: row.accepts_player_ranked,
    status: row.status,
    hiddenBy: row.hidden_by,
    hiddenReason: row.hidden_reason,
    pendingText: row.pending_text ? { displayName: row.pending_text.displayName, intro: row.pending_text.intro } : null,
    version: row.version,
    publishedAt: row.published_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString(),
  };
}

export function staffVenue(row: VenueRow, clubName: string) {
  return {
    ...publicVenue(row, clubName),
    locationId: row.location_id,
    status: row.status,
    hiddenBy: row.hidden_by,
    hiddenReason: row.hidden_reason,
    pendingText: row.pending_text
      ? { name: row.pending_text.name, addressLine: row.pending_text.addressLine, note: row.pending_text.note }
      : null,
    syncedAt: row.synced_at.toISOString(),
  };
}
