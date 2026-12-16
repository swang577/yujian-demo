export type LocalizedText = {
  'zh-CN': string;
  en: string;
};

export type WebNavItem = {
  href: string;
  label: LocalizedText;
};

export type WebRoute = {
  path: string;
  title: LocalizedText;
  view: 'under-construction';
};

export type WebWidget = {
  id: string;
  title: LocalizedText;
};

export type WebModule = {
  id: string;
  nav?: WebNavItem[];
  routes?: WebRoute[];
  widgets?: WebWidget[];
  permissions?: string[];
};

export type ModuleCapability = {
  id: string;
  version: string;
};

export type SportCapability = {
  id: string;
  open: boolean;
};

export type Capabilities = {
  modules: ModuleCapability[];
  sports: SportCapability[];
};
