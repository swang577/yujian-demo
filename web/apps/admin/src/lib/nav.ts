import { defineWebModule, visibleNav, type Capabilities, type WebModule } from '@aiyundong/module-sdk';
import { pickText, type Locale, type LocalizedText } from '@aiyundong/ui';
import { canSeeSection, type SectionId } from './roles';
import type { AdminRole } from './token';

/** Console sections. Module ids are the backend modules that own them (all trunk, so always enabled). */
export const adminSections = {
  merchants: { moduleId: 'tenancy', title: { 'zh-CN': '商户入驻', en: 'Merchant onboarding' } },
  users: { moduleId: 'identity', title: { 'zh-CN': '用户', en: 'Users' } },
  audit: { moduleId: 'admin', title: { 'zh-CN': '审计', en: 'Audit' } },
  modules: { moduleId: 'kernel', title: { 'zh-CN': '模块与开关', en: 'Modules and flags' } },
  refunds: { moduleId: 'commerce', title: { 'zh-CN': '退款', en: 'Refunds' } },
  community: { moduleId: 'community', title: { 'zh-CN': '社区审核', en: 'Community' } },
  reviews: { moduleId: 'reviews', title: { 'zh-CN': '评价审核', en: 'Reviews' } },
  sports: { moduleId: 'sports', title: { 'zh-CN': '运动项目', en: 'Sports' } },
  consent: { moduleId: 'consent', title: { 'zh-CN': '协议文档', en: 'Consent documents' } },
  clubs: { moduleId: 'clubs', title: { 'zh-CN': '俱乐部场馆', en: 'Clubs' } },
  events: { moduleId: 'events', title: { 'zh-CN': '球局活动', en: 'Games and events' } },
  matches: { moduleId: 'rankings', title: { 'zh-CN': '赛事成绩', en: 'Match results' } },
  gear: { moduleId: 'gear-catalog', title: { 'zh-CN': '装备数据', en: 'Gear data' } },
  shop: { moduleId: 'shop', title: { 'zh-CN': '商城', en: 'Shop' } },
  venues: { moduleId: 'tenancy', title: { 'zh-CN': '代建场馆', en: 'Venue setup' } },
  feedback: { moduleId: 'feedback', title: { 'zh-CN': '用户反馈', en: 'Feedback' } },
  pilot: { moduleId: 'venue-records', title: { 'zh-CN': '试点看板', en: 'Pilot dashboard' } },
  stringing: { moduleId: 'stringing', title: { 'zh-CN': '穿线服务', en: 'Stringing' } },
} as const satisfies Record<SectionId, { moduleId: string; title: LocalizedText }>;

export type AdminSection = keyof typeof adminSections;

/** The A1 shell registers its sections through the module-sdk registry (F16). */
export function consoleSectionModules(): WebModule[] {
  const sections = Object.keys(adminSections) as AdminSection[];
  // The registry keys on module id, so sections owned by one module register together.
  return [...new Set(sections.map((section) => adminSections[section].moduleId))].map((id) => {
    const own = sections.filter((section) => adminSections[section].moduleId === id);
    return defineWebModule({
      id,
      nav: own.map((section) => ({ href: `/${section}`, label: adminSections[section].title })),
      routes: own.map((section) => ({ path: `/${section}`, title: adminSections[section].title, view: 'under-construction' as const })),
    });
  });
}

/** Rail entries: the console sections, filtered by module and role. */
export function consoleNav(
  modules: readonly WebModule[],
  capabilities: Capabilities,
  roles: readonly AdminRole[],
  locale: Locale,
): Array<{ href: string; label: string }> {
  return visibleNav(modules, capabilities)
    .filter((item) => {
      const section = item.href.slice(1);
      return Object.prototype.hasOwnProperty.call(adminSections, section) && canSeeSection(roles, section as AdminSection);
    })
    .map((item) => ({ href: item.href, label: pickText(locale, item.label) }));
}
