import { readResult, type Venue } from '@/lib/backend';
import { addDays } from '@/lib/shanghai';
import type { LocationDto } from '@/modules/court-booking/lib/types';
import { HORIZON_DAYS, type Resource, type Schedule } from './types';

/** Server-side reads for the scheduling pages. */
export async function readLocations(venue: Venue) {
  return readResult<{ locations: LocationDto[] }>(`/v1/tenants/${venue.tenantId}/locations`, venue);
}

export async function readCourts(venue: Venue, locationId: string) {
  return readResult<{ resources: Resource[] }>(`/v1/scheduling/resources?locationId=${locationId}&type=court`, venue);
}

export async function readSchedule(venue: Venue, resourceId: string, today: string) {
  const to = addDays(today, HORIZON_DAYS - 1);
  return readResult<Schedule>(`/v1/scheduling/resources/${resourceId}/schedule?from=${today}&to=${to}`, venue);
}

/** `?loc=` is validated against the user's real locations; anything else falls back to the primary one. */
export function pickLocation(locations: LocationDto[], requested: string | undefined, primaryId: string): LocationDto | undefined {
  return locations.find((l) => l.id === requested) ?? locations.find((l) => l.id === primaryId) ?? locations[0];
}
