import type { Locale } from '@aiyundong/ui';
import type { AdminRole } from './token';

export type SectionId = 'merchants' | 'users' | 'audit' | 'modules' | 'refunds' | 'sports' | 'consent' | 'gear' | 'community' | 'reviews' | 'clubs' | 'events' | 'matches' | 'shop' | 'venues' | 'feedback' | 'pilot' | 'stringing';

/** Cosmetic only: the backend is the authority (403 FORBIDDEN). Matrix from the A1 brief 3.3. */
const SECTION_ROLES: Record<SectionId, readonly AdminRole[]> = {
  merchants: ['super_admin', 'ops'],
  users: ['super_admin', 'ops', 'support', 'moderator'],
  audit: ['super_admin', 'ops', 'support', 'moderator'],
  modules: ['super_admin', 'ops', 'support', 'moderator'],
  refunds: ['super_admin', 'ops'],
  sports: ['super_admin', 'ops'],
  consent: ['super_admin'],
  gear: ['super_admin', 'ops'],
  community: ['super_admin', 'moderator'],
  reviews: ['super_admin', 'moderator'],
  // moderators see the text queue; hiding and restoring is `hideClub`
  clubs: ['super_admin', 'ops', 'moderator'],
  events: ['super_admin', 'ops', 'moderator'],
  matches: ['super_admin', 'ops'],
  shop: ['super_admin', 'ops'],
  venues: ['super_admin', 'ops'],
  feedback: ['super_admin', 'ops', 'support'],
  pilot: ['super_admin', 'ops'],
  stringing: ['super_admin', 'ops'],
};

/** Actions narrower than their page. Also cosmetic. */
const ACTION_ROLES = {
  revealPhone: ['super_admin', 'ops', 'support'],
  toggleFlag: ['super_admin'],
  assignRole: ['super_admin', 'ops'],
  hideClub: ['super_admin', 'ops'],
} as const satisfies Record<string, readonly AdminRole[]>;

export function canDo(roles: readonly AdminRole[], action: keyof typeof ACTION_ROLES): boolean {
  return roles.some((role) => (ACTION_ROLES[action] as readonly AdminRole[]).includes(role));
}

export function canSeeSection(roles: readonly AdminRole[], section: SectionId): boolean {
  return roles.some((role) => SECTION_ROLES[section].includes(role));
}

const ROLE_LABELS: Record<AdminRole, { 'zh-CN': string; en: string }> = {
  super_admin: { 'zh-CN': '超级管理员', en: 'Super admin' },
  ops: { 'zh-CN': '运营', en: 'Operations' },
  support: { 'zh-CN': '客服', en: 'Support' },
  moderator: { 'zh-CN': '内容审核', en: 'Moderator' },
};

export function roleLabel(roles: readonly AdminRole[], locale: Locale): string {
  if (roles.length === 0) {
    return locale === 'en' ? 'No role' : '无角色';
  }
  return roles.map((role) => ROLE_LABELS[role][locale]).join(' · ');
}
