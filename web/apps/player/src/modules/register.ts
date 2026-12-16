import { defineWebModule, listModules, registerModule, type Capabilities, type WebModule } from '@aiyundong/module-sdk';

/**
 * Player web modules (P1). Each appears only when GET /v1/capabilities lists it. Later packages add
 * their own (commerce, community, ...) the same way; the tab bar picks their nav up automatically.
 */
export const identityModule = defineWebModule({
  id: 'identity',
  nav: [{ href: '/me/sessions', label: { 'zh-CN': '登录设备', en: 'Signed-in devices' } }],
});
export const consentModule = defineWebModule({
  id: 'consent',
  nav: [{ href: '/me/privacy', label: { 'zh-CN': '隐私与同意', en: 'Privacy and consent' } }],
});
export const profilesModule = defineWebModule({
  id: 'profiles',
  nav: [{ href: '/family', label: { 'zh-CN': '家庭与成员', en: 'Family and members' } }],
});
export const sportsModule = defineWebModule({
  id: 'sports',
  nav: [{ href: '/sports', label: { 'zh-CN': '项目', en: 'Sports' } }],
});

export const commerceModule = defineWebModule({
  id: 'commerce',
  nav: [{ href: '/orders', label: { 'zh-CN': '订单', en: 'Orders' } }],
});

export const communityModule = defineWebModule({
  id: 'community',
  nav: [{ href: '/community', label: { 'zh-CN': '社区', en: 'Community' } }],
});

export const clubsModule = defineWebModule({
  id: 'clubs',
  nav: [{ href: '/clubs', label: { 'zh-CN': '俱乐部', en: 'Clubs' } }],
});

export const eventsModule = defineWebModule({
  id: 'events',
  nav: [
    { href: '/meet', label: { 'zh-CN': '约球', en: 'Games' } },
    { href: '/events', label: { 'zh-CN': '赛事', en: 'Tournaments' } },
  ],
});

export const rankingsModule = defineWebModule({
  id: 'rankings',
  nav: [{ href: '/rank', label: { 'zh-CN': '排行', en: 'Rankings' } }],
});

const modules: WebModule[] = [rankingsModule, eventsModule, clubsModule, identityModule, consentModule, profilesModule, sportsModule, commerceModule, communityModule];

export function ensurePlayerModules(): void {
  const present = new Set(listModules().map((m) => m.id));
  for (const module of modules) {
    if (!present.has(module.id)) registerModule(module);
  }
}

/**
 * True when the capability list names the module. If capabilities could not be loaded (null) the
 * UI fails open: the backend still decides, and a "not available" page would only mislead.
 */
export function moduleOn(capabilities: Capabilities | null, id: string): boolean {
  if (!capabilities) return true;
  return capabilities.modules.some((m) => m.id === id);
}

export type Tab = 'home' | 'sports' | 'orders' | 'community' | 'me';

const TAB_MODULE: Partial<Record<Tab, string>> = { orders: 'commerce', community: 'community' };

/** Tab destinations. Orders and community go to the honest "coming soon" page until a module registers a route. */
export function tabHref(tab: Tab, registered: readonly WebModule[] = listModules()): string {
  switch (tab) {
    case 'home':
      return '/';
    case 'sports':
      return '/sports';
    case 'me':
      return '/me';
    default: {
      const moduleId = TAB_MODULE[tab];
      const hit = registered.find((m) => m.id === moduleId)?.nav?.[0]?.href;
      return hit ?? `/soon/${tab}`;
    }
  }
}
