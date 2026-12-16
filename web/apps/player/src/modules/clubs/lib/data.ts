import 'server-only';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { ApiResult, Guard } from '@/lib/api-result';
import { clientIpHeaders } from '@/lib/client-ip';
import { loadCapabilities } from '@/lib/data';
import { serverGet } from '@/lib/server-fetch';
import { isUuid } from '@/lib/uuid';
import { moduleOn } from '@/modules/register';
import { listPath, type Query } from './directory';
import { isClub, isClubFilters, isClubList, isVenue, type Club, type ClubFilters, type ClubList, type ClubSport, type Venue } from './types';

/** W1: the routes do not exist while the capability is off. */
export async function requireClubs() {
  const caps = await loadCapabilities();
  if (!moduleOn(caps, 'clubs')) notFound();
  return caps;
}

/** Public reads, never with the session. The visitor's IP goes along for the backend's per-IP limit. */
async function publicGet<T>(path: string, guard: Guard<T>): Promise<ApiResult<T>> {
  return serverGet(path, guard, { auth: false, headers: clientIpHeaders(await headers()) });
}

export const loadClubList = (query: Query): Promise<ApiResult<ClubList>> => publicGet(listPath(query), isClubList);
export const loadClubFilters = (sport?: ClubSport): Promise<ApiResult<ClubFilters>> =>
  publicGet(sport ? `clubs/filters?sport=${sport}` : 'clubs/filters', isClubFilters);

async function detail<T>(path: string, id: string, guard: Guard<T>): Promise<ApiResult<T>> {
  if (!isUuid(id)) notFound();
  const result = await publicGet(path, guard);
  if (!result.ok && result.status === 404) notFound();
  return result;
}
export const loadClub = cache((id: string): Promise<ApiResult<Club>> => detail(`clubs/${id}`, id, isClub));
export const loadVenue = cache((id: string): Promise<ApiResult<Venue>> => detail(`clubs/venues/${id}`, id, isVenue));
