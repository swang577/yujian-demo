import { defineWebModule } from './define';
import type { LocalizedText, WebModule } from './types';

export function definePlaceholder(id: string, label: LocalizedText): WebModule {
  return defineWebModule({
    id,
    nav: [{ href: `/${id}`, label }],
    routes: [{ path: `/${id}`, title: label, view: 'under-construction' }],
    widgets: [{ id: `${id}:placeholder`, title: label }],
    permissions: [],
  });
}
