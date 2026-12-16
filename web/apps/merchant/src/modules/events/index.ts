import { defineWebModule } from '@aiyundong/module-sdk';

export const eventsModule = defineWebModule({
  id: 'events',
  nav: [{ href: '/events', label: { 'zh-CN': '球局与赛事', en: 'Games and events' } }],
});
