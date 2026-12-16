import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { isCapabilities, type Capabilities } from '@aiyundong/module-sdk';
import { MEMBER_COOKIE } from './cookies';
import { serverGet } from './server-fetch';
import type { ApiResult } from './api-result';
import { isConsentStatus, isDocumentList, isLegalDocument, type ConsentDocument, type ConsentStatus, type LegalDocument } from '@/modules/consent/lib/types';
import { isInbox, isMe, isSessionList, type DeviceSession, type Me } from '@/modules/identity/lib/types';
import { isHouseholdList, isMember, isSportProfileRead, normalizeMember, type HouseholdSummary, type Member, type SportProfileRead } from '@/modules/profiles/lib/types';
import { activeMemberFrom } from '@/modules/profiles/lib/active-member';
import { isSport, isSportGuide, isSportList, readSchema, type Sport, type SportDetail, type SportGuide, type SportSchema } from '@/modules/sports/lib/types';
import { isUuid } from './uuid';

function mapOk<T, U>(r: ApiResult<T>, f: (t: T) => U): ApiResult<U> {
  return r.ok ? { ...r, data: f(r.data) } : r;
}

export const loadMe = cache(async (): Promise<ApiResult<Me>> => serverGet('auth/me', isMe));

export const loadCapabilities = cache(async (): Promise<Capabilities | null> => {
  const r = await serverGet<Capabilities>('capabilities', isCapabilities, { auth: false });
  return r.ok ? r.data : null;
});

export const loadSports = cache(async (): Promise<ApiResult<Sport[]>> => mapOk(await serverGet('sports', isSportList, { auth: false }), (d: { items: Sport[] }) => d.items));

export const loadSport = cache(async (id: string): Promise<ApiResult<SportDetail>> => serverGet(`sports/${id}`, (v): v is SportDetail => isSport(v), { auth: false }));

export const loadGuide = cache(async (id: string, lang: string): Promise<ApiResult<SportGuide>> => serverGet(`sports/${id}/guide?lang=${lang}`, isSportGuide, { auth: false }));

export const loadSchema = cache(async (id: string): Promise<ApiResult<SportSchema>> => {
  const r = await serverGet<unknown>(`sports/${id}/schema`, undefined, { auth: false });
  if (!r.ok) return r;
  const schema = readSchema(r.data);
  return schema ? { ok: true, status: 200, data: schema } : { ok: false, status: 502, error: { code: 'UNEXPECTED_SHAPE' } };
});

export const loadHouseholds = cache(async (): Promise<ApiResult<HouseholdSummary[]>> => mapOk(await serverGet('profiles/households/mine', isHouseholdList), (d: { households: HouseholdSummary[] }) => d.households));

export const loadMember = cache(async (id: string): Promise<ApiResult<Member>> => {
  if (!isUuid(id)) return { ok: false, status: 404, error: { code: 'NOT_FOUND' } };
  return mapOk(await serverGet(`profiles/members/${id}`, isMember), normalizeMember);
});

/** 404 means "no profile for this sport yet", which is a normal state. */
export const loadSportProfile = cache(async (memberId: string, sportId: string): Promise<ApiResult<SportProfileRead | null>> => {
  const r = await serverGet<SportProfileRead>(`profiles/members/${memberId}/sports/${sportId}`, isSportProfileRead);
  if (!r.ok && r.status === 404) return { ok: true, status: 200, data: null };
  return r;
});

export const loadConsentStatus = cache(async (): Promise<ApiResult<ConsentStatus>> => serverGet('consent/status', isConsentStatus));

export const loadCurrentDocuments = cache(async (): Promise<ApiResult<ConsentDocument[]>> => mapOk(await serverGet('consent/documents/current', isDocumentList), (d: { documents: ConsentDocument[] }) => d.documents));

export const loadLegalDocument = cache(async (doc: string, version: string): Promise<ApiResult<LegalDocument>> => serverGet(`consent/documents/${doc}/versions/${version}`, isLegalDocument, { auth: false }));

export const loadSessions = cache(async (): Promise<ApiResult<DeviceSession[]>> => mapOk(await serverGet('auth/sessions', isSessionList), (d: { sessions: DeviceSession[] }) => d.sessions));

export const loadUnreadCount = cache(async (): Promise<number | null> => {
  const r = await serverGet('notifications/inbox?limit=20', isInbox);
  return r.ok ? r.data.items.filter((i) => i.readAt === null).length : null;
});

/** Active member preference: the cookie is a hint, validated against the household list. */
export const loadActiveMemberId = cache(async (): Promise<string | null> => {
  const [me, households] = await Promise.all([loadMe(), loadHouseholds()]);
  if (!me.ok || !households.ok) return null;
  const cookie = (await cookies()).get(MEMBER_COOKIE)?.value;
  return activeMemberFrom(cookie, households.data, me.data.id);
});
