import 'server-only';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { ApiResult } from '@/lib/api-result';
import { clientIpHeaders } from '@/lib/client-ip';
import { ACCESS_COOKIE } from '@/lib/cookies';
import { loadCapabilities } from '@/lib/data';
import { serverGet } from '@/lib/server-fetch';
import { isUuid } from '@/lib/uuid';
import { moduleOn } from '@/modules/register';
import { gamesPath } from './games';
import { tournamentsPath, type TournamentQuery } from './tournaments';
import { isEligibility, isGameDetail, isGameList, isMySignups, type Eligibility, type GameDetail, type GameList, type MySignups } from './types';

/** W1: the routes do not exist while the capability is off. */
export async function requireEvents() {
  if (!moduleOn(await loadCapabilities(), 'events')) notFound();
}

export async function loadGames(query: Parameters<typeof gamesPath>[0]): Promise<ApiResult<GameList>> {
  return serverGet(gamesPath(query), isGameList, { auth: false, headers: clientIpHeaders(await headers()) });
}

/** Signed in, the backend adds `isHost`, my entries and the masked names. */
export const loadGame = cache(async (id: string): Promise<ApiResult<GameDetail>> => {
  if (!isUuid(id)) notFound();
  const auth = Boolean((await cookies()).get(ACCESS_COOKIE)?.value);
  const result = await serverGet(`events/${id}`, isGameDetail, { auth, headers: clientIpHeaders(await headers()) });
  if (!result.ok && result.status === 404) notFound();
  return result;
});

export const loadMySignups = cache(
  async (state: 'upcoming' | 'past'): Promise<ApiResult<MySignups>> => serverGet(`events/me/registrations?state=${state}`, isMySignups),
);

export async function loadTournaments(query: TournamentQuery & { clubId?: string; venueId?: string; limit?: number }): Promise<ApiResult<GameList>> {
  return serverGet(tournamentsPath(query), isGameList, { auth: false, headers: clientIpHeaders(await headers()) });
}

export async function loadEligibility(id: string): Promise<ApiResult<Eligibility>> {
  if (!isUuid(id)) notFound();
  return serverGet(`events/${id}/eligibility`, isEligibility, { headers: clientIpHeaders(await headers()) });
}
