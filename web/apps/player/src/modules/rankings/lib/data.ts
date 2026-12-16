import 'server-only';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { ApiResult } from '@/lib/api-result';
import { clientIpHeaders } from '@/lib/client-ip';
import { loadCapabilities } from '@/lib/data';
import { serverGet } from '@/lib/server-fetch';
import { moduleOn } from '@/modules/register';
import { boardPath, type BoardQuery } from './query';
import { isBoard, isEventResults, isMemberRatings, type Board, type EventResultsData, type MemberRatings } from './types';

export async function rankingsOn(): Promise<boolean> {
  return moduleOn(await loadCapabilities(), 'rankings');
}

/** W1: the routes do not exist while the capability is off. */
export async function requireRankings() {
  if (!(await rankingsOn())) notFound();
}

export async function loadBoard(query: BoardQuery, limit?: number): Promise<ApiResult<Board>> {
  return serverGet(boardPath(query, limit), isBoard, { auth: false, headers: clientIpHeaders(await headers()) });
}

/** Null while the module is off or the event is not public: the page then shows no results section. */
export async function loadEventResults(eventId: string): Promise<EventResultsData | null> {
  if (!(await rankingsOn())) return null;
  const result = await serverGet(`rankings/events/${eventId}/results`, isEventResults, { auth: false, headers: clientIpHeaders(await headers()) });
  return result.ok ? result.data : null;
}

export async function loadMemberRatings(memberId: string): Promise<ApiResult<MemberRatings>> {
  return serverGet(`rankings/members/${memberId}`, isMemberRatings);
}
