import { defineWebModule } from '@aiyundong/module-sdk';

export const clubsModule = defineWebModule({
  id: 'clubs',
  nav: [{ href: '/club-profile', label: { 'zh-CN': '俱乐部资料', en: 'Club profile' } }],
});
